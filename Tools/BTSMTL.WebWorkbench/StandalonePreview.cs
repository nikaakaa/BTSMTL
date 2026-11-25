using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation.Analysis;
using BTSMTL.Graphs;
using BTSMTL.Orchestration;
using BTSMTL.Timeline;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System.Text.Json.Nodes;
using ThirdPersonSimulation;

namespace BTSMTL.WebWorkbench;

sealed class StandalonePreview(AuthoringDocumentService documents) : IPreviewHost<object, object>, IPreviewQuickAdapter, IPreviewQuickEnvironment
{
    internal const int TickRate = 60;
    static readonly TimelineContractCatalog s_TimelineContracts = TimelineContractCatalog.ForAuthoring([TreeTimelineContracts.CreateAuthoringProvider()]);

    public Task<PreviewHostDescription> Describe(CancellationToken cancellation) => Task.FromResult(
        new PreviewHostDescription("BTSMTL", "Timeline 帧", [], new("rangeEndSeconds", "路线范围（秒）", "0", "1", "10"))
        {
            QuickAuthoring = true,
            Modes = [new("off", "不预览", true, "只编辑作者内容。"),
                new("quick", "快速预览", true, "用当前 Timeline 的片段图运行内置节点，随时间游标查看输出端口。")]
        });

    public object Sources() => new
    {
        scenes = Array.Empty<PreviewSourceFile>(), timelines = Array.Empty<object>(), replays = Array.Empty<object>(),
        quickScenes = Array.Empty<PreviewQuickScene>(), sceneDirectory = "", replayDirectory = "", runDirectory = ""
    };

    public object Inputs(string target, string revision) => throw new NotSupportedException("作者路线预览没有项目场景输入。");

    public Task<IPreviewQuickEnvironment> Open(PreviewQuickTarget target, CancellationToken cancellation)
    {
        cancellation.ThrowIfCancellationRequested();
        if (target.ScenePath is not null || target.ScenePublication is not null)
            throw new ArgumentException("独立工作区的预览入口需要作者 Timeline。");
        return Task.FromResult<IPreviewQuickEnvironment>(this);
    }

    string? IPreviewQuickEnvironment.ScenePath => null;
    string IPreviewQuickEnvironment.CarrierPath => "";
    string IPreviewQuickEnvironment.CarrierIdentity => "";
    string IPreviewQuickEnvironment.ActorId => "";
    string IPreviewQuickEnvironment.ActorScope => "";
    int IPreviewQuickEnvironment.TickRate => TickRate;
    IReadOnlyList<GraphHostInputDescriptor> IPreviewQuickEnvironment.Inputs => [];
    public IReadOnlyList<TimelineStaticInputRequest> Requests => [];
    public IReadOnlyDictionary<string, OrchestrationValueKind> InputKinds { get; } = new Dictionary<string, OrchestrationValueKind>();
    public string? SelectPlayerBuild(IEnumerable<JsonNode> builds) => null;
    public IPreviewInputKeyAdapter Keys => throw new NotSupportedException("作者路线预览没有项目按键输入。");

    async Task<PreviewQuickDocumentChoice[]> IPreviewQuickEnvironment.Documents() => Choices(await documents.Repository.Read());

    public async Task<IPreviewQuickCapture> Capture(PreviewQuickRoot root, Action<string>? mark, CancellationToken cancellation)
    {
        PreviewQuickAuthoringTarget target = root.Authoring;
        IReadOnlyList<AuthoringDocumentSnapshot> saved = await documents.Repository.Read(cancellation);
        AuthoringDocumentSnapshot? previous = saved.FirstOrDefault(document =>
            document.Kind == AuthoringDocumentKind.Timeline && document.DocumentPath == target.DocumentPath);
        string savedRevision = previous?.Revision ?? "";
        if (target.SavedRevision != savedRevision)
            throw new InvalidOperationException("Timeline 的保存修订已变化，请重新读取预览来源。");
        IReadOnlyList<AuthoringDocumentSnapshot> view = root is PreviewQuickWebRoot web
            ? documents.Repository.EditingView(saved, documents.Writes(web.EditingView)) : saved;
        AuthoringDocumentSnapshot document = Find(view, target.DocumentPath);
        if (target.Entry is not PreviewQuickTimelineEntry entry || entry.TimelineId != document.Identity)
            throw new ArgumentException("预览入口不属于所选作者 Timeline。");
        TimelineData timeline = ReadTimeline(document);
        GraphSource[] graphs = ReadGraphs(document, timeline);
        var owners = graphs.Select(graph => graph.Document.VariableOwnerId).ToHashSet(StringComparer.Ordinal);
        var declarations = view.Where(item => item.Kind == AuthoringDocumentKind.Variables && owners.Contains(item.Identity))
            .OrderBy(item => item.DocumentPath, StringComparer.Ordinal).ToArray();
        var savedRevisions = saved.Where(item => item.Kind == AuthoringDocumentKind.Variables && owners.Contains(item.Identity))
            .ToDictionary(item => item.DocumentPath, item => item.Revision, StringComparer.Ordinal);
        PreviewQuickDocument[] dependencies = declarations.Select(item =>
        {
            string declarationRevision = savedRevisions.GetValueOrDefault(item.DocumentPath, "");
            return new PreviewQuickDocument(item.Kind.Id, item.DocumentPath, item.Identity, item.Revision, declarationRevision,
                item.Revision != declarationRevision);
        }).ToArray();
        string revision = dependencies.Length == 0 ? document.Revision :
            StableHash.Compute([document.Revision, .. dependencies.Select(item => item.Revision)]).Value;
        var snapshot = new PreviewQuickDocument(document.Kind.Id, document.DocumentPath, document.Identity,
            document.Revision, savedRevision, document.Revision != savedRevision);
        string kind = root is PreviewQuickWebRoot ? "webEditingView" : "authoringDocument";
        var identity = new PreviewQuickSource(kind, target, revision, null, [snapshot, .. dependencies]);
        PreviewQuickDocumentChoice[] choices = previous is null
            ? [.. Choices(saved), Choice(document, savedRevision)] : Choices(saved);
        return new CaptureView(document, timeline, graphs, declarations, identity, choices);
    }

    static AuthoringDocumentSnapshot Find(IReadOnlyList<AuthoringDocumentSnapshot> view, string path) => view
        .FirstOrDefault(document => document.Kind == AuthoringDocumentKind.Timeline && document.DocumentPath == path)
        ?? throw new FileNotFoundException($"找不到作者 Timeline {path}。");

    static PreviewQuickDocumentChoice[] Choices(IReadOnlyList<AuthoringDocumentSnapshot> view) => view
        .Where(document => document.Kind == AuthoringDocumentKind.Timeline)
        .Select(document => Choice(document, document.Revision)).ToArray();

    static PreviewQuickDocumentChoice Choice(AuthoringDocumentSnapshot document, string savedRevision)
    {
        string name = (string)document.Root["m_Name"]!;
        return new(document.Kind.Id, document.DocumentPath, document.Identity, name, savedRevision,
            [new(new PreviewQuickTimelineEntry(document.Identity), name, true)]);
    }

    sealed class CaptureView(AuthoringDocumentSnapshot document, TimelineData timeline, GraphSource[] graphs,
        AuthoringDocumentSnapshot[] declarations, PreviewQuickSource identity, PreviewQuickDocumentChoice[] choices) : IPreviewQuickCapture
    {
        public PreviewQuickSource Identity => identity;
        public string Label => (string)document.Root["m_Name"]!;
        public string ExecutionContextIdentity => document.Identity;
        public string ContentKey => identity.Revision;
        public string ScopeKey => document.DocumentPath;
        public string SceneApplyUnavailableReason => "作者路线未关联项目场景。";
        public TimelineContractCatalog TimelineContracts => s_TimelineContracts;
        public IReadOnlyList<PreviewQuickSpawn> Spawns => [];
        public PreviewQuickDocumentChoice[] Documents() => choices;
        public PreviewQuickInputPlan[] InputPlans() => [];
        public string GraphOwner(string graphId) => document.DocumentPath;
        public string TimelineOwner(string timelineId) => document.DocumentPath;
        public Task<IPreviewQuickCapture> CaptureSpawn(PreviewQuickSpawn spawn, CancellationToken cancellation) =>
            throw new NotSupportedException("作者路线预览没有项目对象生成。");
        public JObject RoutePayload(TimelineStaticRoute route) => throw new NotSupportedException("作者路线预览无需发布播放器内容。");

        public TimelineData ReadTimeline(string timelineId) => StandalonePreview.ReadTimeline(document);

        public IPreviewQuickCompiledContent Compile()
        {
            var sources = graphs.ToDictionary(graph => graph.Document.AuthoringId, graph =>
                (IReadOnlyList<TimelineContentDependency>)[new(TimelineGraphBinding.TreeDependencyIdentity(graph.Document.AuthoringId),
                    TimelineGraphBinding.TreeDependencyKind, graph.Path, graph.Revision)], StringComparer.Ordinal);
            TimelineContentDiscoveryResult result = TimelineContentDiscovery.Discover(timeline, TimelineContracts, new TimelineGraphSourceBindings(sources));
            if (!result.IsValid)
                throw new InvalidDataException(string.Join("\n", result.Errors));
            TimelineContentUnit content = result.Content;
            return new CompiledContent([content], new(() =>
            {
                var compiler = new StandaloneGraphCompiler(graphs.ToDictionary(graph => graph.Document.AuthoringId, graph => graph.Document,
                    StringComparer.Ordinal), declarations.ToDictionary(item => item.Identity,
                    item => BtsmtlGraphVariableDeclarationsJson.Read(item.Root), StringComparer.Ordinal));
                var programs = graphs.Select(graph => compiler.Compile(graph.Document, graph.Revision)).ToArray();
                return new StandaloneTimelineExecution(content, identity.Revision, programs, TickRate);
            }));
        }
    }

    static TimelineData ReadTimeline(AuthoringDocumentSnapshot document)
    {
        var serializer = new JsonSerializer { DateParseHandling = DateParseHandling.None };
        object ReadValue(JToken token, Type type)
        {
            if (type == typeof(List<TimelineMarker>))
                return token.Select(item => (TimelineMarker)ReadValue(item, typeof(TimelineMarker))).ToList();
            if (type != typeof(TreeClip) && type != typeof(TimelineMarker))
                return token.ToObject(type, serializer)!;
            object instance = Activator.CreateInstance(type)!;
            foreach (var field in TimelineJson.StoredFields(type))
                if (token[field.Key] is { } value)
                    field.Value.SetValue(instance, ReadValue(value, field.Value.FieldType));
            return instance;
        }

        TimelineData timeline = TimelineJson.Read(document.Root, ReadValue);
        timeline.Init();
        timeline.BindContentFingerprint(document.FileRevision(document.Kind.RootFile));
        return timeline;
    }

    static GraphSource[] ReadGraphs(AuthoringDocumentSnapshot document, TimelineData timeline)
    {
        var references = timeline.Tracks.SelectMany(track => track.Clips
            .OfType<ITimelineTreeClipAuthoringSource>().Select(clip => (Id: clip.AssetTreeId, Role: StandaloneAuthoring.TimelineBody))
            .Concat(track.Markers.Select(marker => (Id: marker.GraphId, Role: StandaloneAuthoring.TimelineTrigger)))).Distinct();
        return references.Select(reference =>
        {
            string file = $"graphs/{reference.Id}.json";
            JObject? graph = document.Files.ContainsKey(file) ? document.Read(file) : null;
            if ((string?)graph?["AuthoringId"] != reference.Id || (string?)graph?["Role"] != reference.Role)
                throw new InvalidDataException($"Timeline「{timeline.Name}」引用的图「{reference.Id}」需要本文档内的 {reference.Role} 图。");
            return new GraphSource(BtsmtlGraphDocumentJson.Read(graph!), Path.Combine(document.DirectoryPath, file), document.FileRevision(file));
        }).ToArray();
    }

    sealed record GraphSource(BtsmtlGraphDocument Document, string Path, string Revision);

    sealed record CompiledContent(IReadOnlyList<TimelineContentUnit> Timelines, Lazy<StandaloneTimelineExecution> Execution)
        : IPreviewQuickCompiledContent, IQuickPreviewGraphExecution
    {
        public IReadOnlyDictionary<string, OrchestrationStaticQueryInput> Graphs { get; } = new Dictionary<string, OrchestrationStaticQueryInput>();
        public IReadOnlyList<PreviewQuickProgramInput> Programs => [];
        public PreviewQuickPublication Publish(PreviewQuickPublishRequest request) =>
            throw new NotSupportedException("作者路线预览无需发布播放器内容。");

        public PreviewQuickGraphExecution Observe(OrchestrationTime end, CancellationToken cancellation)
        {
            try
            {
                return new PreviewQuickGraphCompleted(Execution.Value.Sample(end, cancellation));
            }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException or InvalidDataException)
            {
                return new PreviewQuickGraphFailed(WorkbenchErrors.Explain(error));
            }
        }
    }
}
