using System.Collections.Concurrent;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using BTSMTL.Authoring.Workspace;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public sealed record PlayerPreviewResume(Guid LiveId, JsonObject Command);
public sealed record PlayerPreviewJobOwner(string Machine, string Platform, int ProcessId, DateTime StartedAtUtc);
public sealed record PlayerPreviewJobReceipt(PlayerPreviewRequest Request, string Stage,
    DateTimeOffset AcceptedAt, DateTimeOffset? FinishedAt, Guid? LiveId, string? ArchivePath,
    PlayerCommandReceipt? Load, JsonObject? Result, string? Error, Guid? CachedFrom = null)
{
    public Guid JobId => Request.RequestId;
    public string PlayerBuildId => Request.PlayerBuildId;
    public string StatusPath => $"/api/preview/player-jobs/{JobId:N}";
    public PlayerPreviewResume? Resume { get; init; }
    public PlayerPreviewJobOwner? Owner { get; init; }
    public string? AdoptedMode { get; init; }
}

public sealed record PlayerPreviewJobList(int Capacity, int Concurrency, int Players, int Queued, int ArchiveCacheCapacity,
    PlayerPreviewJobReceipt[] Items);
public sealed record PlayerPreviewJobView(PlayerPreviewJobReceipt Receipt, PreviewArchiveDigest? Archive);
public sealed record PlayerPreviewCancellation(Guid JobId, bool CancellationRequested, string JobStage, string Reason);

public sealed partial class PlayerPreviewJobs
{
    const int QueueCapacity = 8;
    const int ArchiveCacheCapacity = 16;
    static readonly PlayerPreviewJobOwner s_Owner = CurrentOwner();
    readonly Channel<QueuedPlayerPreview> m_Queue = Channel.CreateBounded<QueuedPlayerPreview>(new BoundedChannelOptions(QueueCapacity)
    { SingleReader = true, FullMode = BoundedChannelFullMode.Wait });
    readonly ConcurrentDictionary<Guid, SemaphoreSlim> m_Gates = new();
    readonly ConcurrentDictionary<Guid, CancellationTokenSource> m_Cancellations = new();
    readonly ConcurrentDictionary<Guid, SemaphoreSlim> m_ResumeGates = new();
    readonly CancellationTokenSource m_Stop = new();
    readonly object m_PoolGate = new();
    readonly List<PoolPlayer> m_Pool = new();
    readonly SemaphoreSlim m_PoolReleased = new(0);
    readonly Dictionary<string, PlayerPreviewJobReceipt> m_ArchiveCache = new(StringComparer.Ordinal);
    readonly Queue<string> m_ArchiveCacheOrder = new();
    readonly Dictionary<string, Task> m_Running = new(StringComparer.Ordinal);
    long m_PlayerPeakBytes;

    public bool HasActiveJobs => !m_Cancellations.IsEmpty;

    sealed record QueuedPlayerPreview(PlayerPreviewJobReceipt Receipt, PlayerLiveSessions Live, int Port,
        CancellationTokenSource Cancellation);

    public Task<PlayerPreviewJobReceipt> Start(PlayerPreviewRequest input, PlayerLiveSessions live, int port)
    {
        if (input.ProjectParameters.ValueKind == JsonValueKind.Undefined)
            throw new ArgumentException("新建 Player 作业需要 projectParameters。请先读取 creation-options。");
        if (input.Mode != PlayerPreviewMode.Real)
            throw new ArgumentException("Player作业必须明确mode=real；off只编辑内容，quick使用原生Timeline快速路线接口，不能创建Player执行作业。");
        if (input.Channels == null)
            throw new ArgumentException("Player作业需要明确channels录制通道；使用creation-options读取本次预览通道。");
        m_Adapter.ValidateJob(input);
        return Enqueue(input, null, live, port);
    }

    internal Task<PlayerPreviewJobReceipt> Resume(Guid jobId, Guid liveId, PlayerPreviewTarget target,
        JsonObject command, PlayerLiveSessions live)
    {
        PlayerPreviewRequest request = m_Adapter.ResumeRequest(jobId, target, command);
        return Enqueue(request, new(liveId, (JsonObject)command.DeepClone()), live, 0);
    }

    async Task<PlayerPreviewJobReceipt> Enqueue(PlayerPreviewRequest input, PlayerPreviewResume? resume,
        PlayerLiveSessions live, int port)
    {
        if (input.RequestId == Guid.Empty)
            throw new ArgumentException("Player作业需要非空requestId/jobId。");
        SemaphoreSlim gate = m_Gates.GetOrAdd(input.RequestId, _ => new(1));
        await gate.WaitAsync();
        try
        {
            string path = ReceiptPath(input.RequestId);
            var receipt = new PlayerPreviewJobReceipt(input, "queued", DateTimeOffset.UtcNow,
                null, null, null, null, null, null) { Resume = resume, Owner = s_Owner };
            if (File.Exists(path) || !WorkbenchArtifacts.TryCreate(path, receipt))
            {
                PlayerPreviewJobReceipt recorded = ReadObservedJob(path);
                if (RequestIdentity(recorded.Request, recorded.Resume) != RequestIdentity(input, resume))
                    throw new InvalidOperationException("同一Player作业身份已用于不同构建、内容、输入或采集范围。");
                return recorded;
            }
            var cancellation = CancellationTokenSource.CreateLinkedTokenSource(m_Stop.Token);
            m_Cancellations[input.RequestId] = cancellation;
            if (!m_Queue.Writer.TryWrite(new(receipt, live, port, cancellation)))
            {
                m_Cancellations.TryRemove(input.RequestId, out _);
                cancellation.Dispose();
                return SaveJob(receipt with { Stage = "rejected", FinishedAt = DateTimeOffset.UtcNow,
                    Error = $"常驻Player作业队列已满或已停止，容量为{QueueCapacity}。" });
            }
            return receipt;
        }
        finally { gate.Release(); }
    }

    public PlayerPreviewJobList ListJobs()
    {
        string directory = Path.Combine(m_Runs, "player-jobs");
        int players;
        lock (m_PoolGate)
            players = m_Pool.Count;
        return new(QueueCapacity, m_PoolLimit, players, m_Queue.Reader.Count, ArchiveCacheCapacity,
            Directory.Exists(directory) ? Directory.EnumerateFiles(directory, "receipt.json", SearchOption.AllDirectories)
                .Select(ReadObservedJob).OrderByDescending(receipt => receipt.AcceptedAt).ToArray()
                : []);
    }

    public PlayerPreviewJobView ReadJob(Guid id)
    {
        PlayerPreviewJobReceipt receipt = ReadJobReceipt(id);
        return new(receipt, receipt.ArchivePath is { } path ? m_Adapter.ArchiveDigest(path) : null);
    }

    public async Task<PlayerPreviewCancellation> Cancel(Guid id)
    {
        SemaphoreSlim gate = m_Gates.GetOrAdd(id, _ => new(1));
        await gate.WaitAsync();
        try
        {
            PlayerPreviewJobReceipt receipt = ReadJobReceipt(id);
            if (receipt.Stage is "queued" or "running" &&
                m_Cancellations.TryGetValue(id, out CancellationTokenSource? cancellation))
            {
                cancellation.Cancel();
                return new(id, true, receipt.Stage, "已请求取消；作业终态以同一作业回执为准。");
            }
            return new(id, false, receipt.Stage, "当前Host没有正在执行或排队的该作业。");
        }
        finally { gate.Release(); }
    }

    public string ArchiveFile(Guid id, string relative)
    {
        string directory = Path.GetDirectoryName(SealedArchive(id))!;
        string path = Path.GetFullPath(Path.Combine(directory, relative));
        if (Path.IsPathRooted(relative) || !path.StartsWith(directory + Path.DirectorySeparatorChar, WorkbenchArtifacts.PathComparison))
            throw new ArgumentException("归档文件必须属于本次封存的正式目录。");
        return File.Exists(path) ? path : throw new FileNotFoundException($"Player归档没有文件'{relative}'。");
    }

    public string SealedArchive(Guid id)
    {
        PlayerPreviewJobReceipt receipt = ReadJobReceipt(id);
        return receipt.ArchivePath
            ?? throw new InvalidOperationException("本次尚未收到Player的封存归档回执，不能读取其二进制页或图片。");
    }

    public void Stop()
    {
        m_Queue.Writer.TryComplete();
        m_Stop.Cancel();
    }

    async Task Dispatch()
    {
        await foreach (QueuedPlayerPreview queued in m_Queue.Reader.ReadAllAsync())
        {
            if (queued.Receipt.Resume is { } resume)
                _ = RunResume(queued, resume);
            else
                await Admit(queued);
        }
    }

    // 已有同内容同输入的档案直接返回；同键作业仍在运行时等它结束再判断，不另占播放器。
    async Task Admit(QueuedPlayerPreview queued)
    {
        PlayerPreviewJobReceipt receipt = queued.Receipt;
        CancellationToken cancellation = queued.Cancellation.Token;
        string key = ArchiveCacheKey(receipt.Request);
        TaskCompletionSource? running = null;
        PoolPlayer player;
        PlayerLiveSessions.PreparedLoad load;
        try
        {
            cancellation.ThrowIfCancellationRequested();
            PlayerPreviewJobReceipt? cached;
            Task? previous = null;
            lock (m_PoolGate)
            {
                if (!m_ArchiveCache.TryGetValue(key, out cached) && !m_Running.TryGetValue(key, out previous))
                {
                    running = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    m_Running.Add(key, running.Task);
                }
            }
            if (cached != null)
            {
                _ = ResolveOutputDirectory(receipt.Request.OutputDirectory);
                SaveJob(receipt with { Stage = "completed", FinishedAt = DateTimeOffset.UtcNow,
                    LiveId = cached.LiveId, ArchivePath = cached.ArchivePath, Result = cached.Result,
                    AdoptedMode = cached.AdoptedMode, CachedFrom = cached.JobId });
                await Finish(queued, null);
                return;
            }
            if (previous != null)
            {
                _ = AfterRunning(previous, queued);
                return;
            }
            load = queued.Live.PrepareLoad(m_Adapter.JobLoad(receipt.Request));
            cancellation.ThrowIfCancellationRequested();
            player = await AcquirePlayer(queued.Live, receipt.Request, queued.Port, cancellation);
        }
        catch (Exception failure)
        {
            EndRunning(key, running);
            SaveFailure(receipt, failure, cancellation);
            await Finish(queued, null);
            return;
        }
        _ = Run(queued, player, key, running, id => queued.Live.LoadPrepared(id, load));
    }

    async Task AfterRunning(Task previous, QueuedPlayerPreview queued)
    {
        try { await previous.WaitAsync(queued.Cancellation.Token); }
        catch (Exception failure)
        {
            SaveFailure(queued.Receipt, failure, queued.Cancellation.Token);
            await Finish(queued, null);
            return;
        }
        await Admit(queued);
    }

    // 续播使用调用者自己的实时会话，不占常驻池；同一会话的续播依次执行。
    async Task RunResume(QueuedPlayerPreview queued, PlayerPreviewResume resume)
    {
        SemaphoreSlim gate = m_ResumeGates.GetOrAdd(resume.LiveId, _ => new(1));
        try { await gate.WaitAsync(queued.Cancellation.Token); }
        catch (Exception failure)
        {
            SaveFailure(queued.Receipt, failure, queued.Cancellation.Token);
            await Finish(queued, null);
            return;
        }
        try { await Run(queued, null, null, null, id => queued.Live.SendResolvedCommand(id, resume.Command)); }
        finally { gate.Release(); }
    }

    async Task Run(QueuedPlayerPreview queued, PoolPlayer? player, string? cacheKey, TaskCompletionSource? running,
        Func<Guid, Task<PlayerCommandReceipt>> sendLoad)
    {
        PlayerPreviewJobReceipt receipt = queued.Receipt;
        CancellationToken cancellation = queued.Cancellation.Token;
        try
        {
            PlayerPreviewRequest request = receipt.Request;
            Guid id = player?.LiveId ?? receipt.Resume!.LiveId;
            receipt = SaveJob(receipt with { Stage = "running", LiveId = id });
            using (var starting = CancellationTokenSource.CreateLinkedTokenSource(cancellation))
            {
                starting.CancelAfter(TimeSpan.FromMinutes(2));
                await queued.Live.Ready(id, starting.Token);
            }
            string executionMode = receipt.Resume == null ? "batch" : "interactive";
            if (RecordingUnavailableReason(queued.Live.Identity(id), executionMode, request.Channels!) is { } unavailable)
            {
                receipt = SaveJob(receipt with { Stage = "unavailable", FinishedAt = DateTimeOffset.UtcNow,
                    Error = unavailable });
                return;
            }
            PlayerCommandReceipt load = await sendLoad(id);
            if (load.Stage == "submitted")
                load = await queued.Live.CompleteCommand(id, load.CommandId!, cancellation);
            receipt = receipt with { Load = load };
            if (load.Stage != "applied")
                throw new InvalidOperationException((string?)load.Ack?["error"] ?? "Player未采用作业内容与输入。");
            receipt = SaveJob(receipt with { AdoptedMode = load.AdoptedMode });
            JsonObject result = await queued.Live.ArchiveResult(id, request.RequestId, cancellation);
            receipt = receipt with { Result = result };
            string path = Path.GetFullPath((string)result["path"]!);
            string expected = Path.GetFullPath(Path.Combine(request.OutputDirectory, "archive.json"));
            if (!string.Equals(path, expected, WorkbenchArtifacts.PathComparison))
                throw new InvalidDataException("Player实际归档路径与本次输出目录不一致。");
            PlayerArchiveResult archive = m_Adapter.ValidateArchive(path, request);
            bool completed = (string?)result["status"] == "completed" && archive.Completed;
            receipt = SaveJob(receipt with { Stage = completed ? "completed" : "failed", ArchivePath = path,
                AdoptedMode = archive.AdoptedMode,
                FinishedAt = DateTimeOffset.UtcNow, Error = completed ? null : (string?)result["error"] });
            if (completed && cacheKey != null) CacheArchive(cacheKey, receipt);
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested)
        {
            if (receipt.LiveId is { } id)
                await queued.Live.Stop(id);
            receipt = SaveJob(receipt with { Stage = "cancelled", FinishedAt = DateTimeOffset.UtcNow, Error = "Player作业已取消。" });
        }
        catch (Exception failure)
        {
            receipt = SaveFailure(receipt, failure, cancellation);
        }
        finally
        {
            if (player != null)
                ReleasePlayer(queued.Live, player);
            EndRunning(cacheKey, running);
            await Finish(queued, receipt.LiveId);
        }
    }

    string? RecordingUnavailableReason(PlayerLiveIdentity identity, string executionMode, PlayerObservationChannel[] channels)
    {
        string protocol = m_Adapter.ObservationProtocol;
        if (identity.ObservationProtocol != protocol)
            return $"Player 的观察协议为 '{identity.ObservationProtocol ?? "未声明"}'，本次需要 '{protocol}'。";
        if (!identity.ExecutionModes.Contains(executionMode, StringComparer.Ordinal))
            return $"Player 未声明录制执行方式 '{executionMode}'。";
        foreach (PlayerObservationChannel channel in channels)
        {
            string name = JsonNamingPolicy.CamelCase.ConvertName(channel.ToString());
            if (!identity.Channels.Contains(name, StringComparer.Ordinal))
                return $"Player 未声明录制通道 '{name}'。";
            if (channel == PlayerObservationChannel.Images && identity.ImageEncoding != "image/jpeg")
                return $"Player 的图像编码为 '{identity.ImageEncoding ?? "未声明"}'，录制 'images' 通道需要 'image/jpeg'。";
        }
        return null;
    }

    PlayerPreviewJobReceipt SaveFailure(PlayerPreviewJobReceipt receipt, Exception failure, CancellationToken cancellation) =>
        SaveJob(failure switch
        {
            OperationCanceledException when cancellation.IsCancellationRequested =>
                receipt with { Stage = "cancelled", FinishedAt = DateTimeOffset.UtcNow, Error = "Player作业已取消。" },
            PlayerInputUnavailableException =>
                receipt with { Stage = "unavailable", FinishedAt = DateTimeOffset.UtcNow, Error = failure.Message },
            _ => receipt with { Stage = m_Stop.IsCancellationRequested ? "cancelled" : "failed",
                FinishedAt = DateTimeOffset.UtcNow, Error = failure.Message }
        });

    async Task Finish(QueuedPlayerPreview queued, Guid? liveId)
    {
        if (liveId is { } id)
            queued.Live.ForgetArchive(id, queued.Receipt.JobId);
        SemaphoreSlim gate = m_Gates[queued.Receipt.JobId];
        await gate.WaitAsync();
        try
        {
            m_Cancellations.TryRemove(queued.Receipt.JobId, out _);
            queued.Cancellation.Dispose();
        }
        finally { gate.Release(); }
    }

    void EndRunning(string? key, TaskCompletionSource? running)
    {
        if (running == null)
            return;
        lock (m_PoolGate)
            m_Running.Remove(key!);
        running.SetResult();
    }

    // 常驻池：优先复用同构建、同画面尺寸的空闲播放器；没有时按实测内存决定是否新开，否则替换空闲的旧播放器或排队等待。
    async Task<PoolPlayer> AcquirePlayer(PlayerLiveSessions live, PlayerPreviewRequest request, int port,
        CancellationToken cancellation)
    {
        while (true)
        {
            PoolPlayer? chosen = null;
            bool start = false;
            bool replace = false;
            lock (m_PoolGate)
            {
                m_Pool.RemoveAll(player => !player.Busy && !live.Identity(player.LiveId).Running);
                PoolPlayer? idle = null;
                foreach (PoolPlayer player in m_Pool)
                {
                    if (player.Busy)
                        continue;
                    PlayerLiveIdentity identity = live.Identity(player.LiveId);
                    if (identity.PlayerBuildId == request.PlayerBuildId &&
                        identity.Width == request.Width && identity.Height == request.Height)
                    {
                        chosen = player;
                        break;
                    }
                    idle ??= player;
                }
                if (chosen == null && CanGrowPool())
                {
                    chosen = new PoolPlayer();
                    m_Pool.Add(chosen);
                    start = true;
                }
                else if (chosen == null && idle != null)
                {
                    chosen = idle;
                    start = replace = true;
                }
                if (chosen != null)
                    chosen.Busy = true;
            }
            if (chosen == null)
            {
                await m_PoolReleased.WaitAsync(cancellation);
                continue;
            }
            if (!start)
                return chosen;
            try
            {
                if (replace)
                    await live.Stop(chosen.LiveId);
                m_Stop.Token.ThrowIfCancellationRequested();
                Guid id = Guid.NewGuid();
                await live.Start(new(id, request.PlayerBuildId, request.Width, request.Height, HideWindow: true),
                    port, LivePlayerPurpose.Recording);
                chosen.LiveId = id;
                return chosen;
            }
            catch
            {
                lock (m_PoolGate)
                    m_Pool.Remove(chosen);
                m_PoolReleased.Release();
                throw;
            }
        }
    }

    bool CanGrowPool()
    {
        if (m_Pool.Count == 0)
            return true;
        if (m_Pool.Count >= m_PoolLimit || m_PlayerPeakBytes == 0)
            return false;
        return m_Adapter.CanStartAdditionalPlayer(m_PlayerPeakBytes);
    }

    void ReleasePlayer(PlayerLiveSessions live, PoolPlayer player)
    {
        long? peak = live.PeakWorkingSet(player.LiveId);
        lock (m_PoolGate)
        {
            if (peak is { } bytes)
                m_PlayerPeakBytes = Math.Max(m_PlayerPeakBytes, bytes);
            player.Busy = false;
        }
        m_PoolReleased.Release();
    }

    string ArchiveCacheKey(PlayerPreviewRequest request) => WorkbenchArtifacts.Hash(System.Text.Encoding.UTF8.GetBytes(
        AuthoringJsonText.Compact(JToken.Parse(JsonSerializer.Serialize(new
        {
            Protocol = m_Adapter.ObservationProtocol, request.Mode, request.PlayerBuildId, request.ProjectParameters,
            request.Width, request.Height, request.Quality, Channels = request.Channels!.Order().ToArray()
        }, WorkbenchArtifacts.JsonOptions)))));

    void CacheArchive(string key, PlayerPreviewJobReceipt receipt)
    {
        lock (m_PoolGate)
        {
            if (m_ArchiveCache.Count == ArchiveCacheCapacity)
                m_ArchiveCache.Remove(m_ArchiveCacheOrder.Dequeue());
            m_ArchiveCache.Add(key, receipt);
            m_ArchiveCacheOrder.Enqueue(key);
        }
    }

    static string RequestIdentity(PlayerPreviewRequest request, PlayerPreviewResume? resume)
    {
        object value = resume is null ? request : new { Request = request, Resume = resume };
        return AuthoringJsonText.Compact(JToken.Parse(JsonSerializer.Serialize(value, WorkbenchArtifacts.JsonOptions)));
    }

    static PlayerPreviewJobOwner CurrentOwner()
    {
        using var process = Process.GetCurrentProcess();
        return new(Environment.MachineName, RuntimeInformation.RuntimeIdentifier, process.Id,
            process.StartTime.ToUniversalTime());
    }

    enum OwnerState { Running, Exited, Unconfirmed }

    static OwnerState ObserveOwner(PlayerPreviewJobOwner? owner)
    {
        if (owner == s_Owner)
            return OwnerState.Running;
        if (owner is null || owner.Machine != s_Owner.Machine || owner.Platform != s_Owner.Platform)
            return OwnerState.Unconfirmed;
        try
        {
            using var process = Process.GetProcessById(owner.ProcessId);
            return process.HasExited || process.StartTime.ToUniversalTime() != owner.StartedAtUtc
                ? OwnerState.Exited : OwnerState.Running;
        }
        catch (ArgumentException) { return OwnerState.Exited; }
        catch (InvalidOperationException) { return OwnerState.Exited; }
        catch (Win32Exception) { return OwnerState.Unconfirmed; }
    }

    static PlayerPreviewJobReceipt ReadObservedJob(string path)
    {
        var receipt = WorkbenchArtifacts.Read<PlayerPreviewJobReceipt>(path);
        if (receipt.Stage is not ("queued" or "running"))
            return receipt;
        return ObserveOwner(receipt.Owner) switch
        {
            OwnerState.Running => receipt,
            OwnerState.Exited => receipt with { Stage = "interrupted",
                Error = "受理录制的 Host 已退出，未收到录制结束回执。可从当前内容新建运行。" },
            _ => receipt with { Stage = "unconfirmed",
                Error = "当前 Host 无法核对这条录制的受理进程，尚未确认录制终态。可查看原 Host 或新建运行。" }
        };
    }

    string ReceiptPath(Guid id) => Path.Combine(m_Runs, "player-jobs", id.ToString("N"), "receipt.json");

    PlayerPreviewJobReceipt ReadJobReceipt(Guid id) => ReadObservedJob(ReceiptPath(id));

    PlayerPreviewJobReceipt SaveJob(PlayerPreviewJobReceipt receipt)
    {
        WorkbenchArtifacts.Write(ReceiptPath(receipt.JobId), receipt);
        return receipt;
    }

    sealed class PoolPlayer
    {
        public Guid LiveId;
        public bool Busy;
    }
}
