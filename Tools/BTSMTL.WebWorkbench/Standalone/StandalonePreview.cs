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

namespace BTSMTL.WebWorkbench;

sealed class StandalonePreview(AuthoringDocumentService documents) : IPreviewHost<object, object>, IPreviewQuickAdapter, IPreviewQuickEnvironment
{
    internal const int TickRate = 60;
    static readonly TimelineContractCatalog s_TimelineContracts = TimelineContractCatalog.ForAuthoring([TreeTimelineContracts.CreateAuthoringProvider()]);

    public Task<PreviewHostDescription> Describe(CancellationToken cancellation) => Task.FromResult(
        new PreviewHostDescription("BTSMTL", "预览帧", [], new("rangeEndSeconds", "路线范围（秒）", "0", "1", "10"))
        {
            QuickAuthoring = true,
            Modes = [new("off", "不预览", true, "只编辑作者内容。"),
                new("quick", "快速预览", true, "运行普通图入口，或查看 Timeline 片段图和标记图的端口输出。")]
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
            throw new ArgumentException("独立工作区需要选择作者图或 Timeline。");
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

    async Task<PreviewQuickDocumentChoice[]> IPreviewQuickEnvironment.Documents() =>
        Choices(await documents.Repository.Read()).ToArray();

    public async Task<IPreviewQuickCapture> Capture(PreviewQuickRoot root, bool includeDirectory, Action<string>? mark,
        CancellationToken cancellation)
    {
        PreviewQuickAuthoringTarget target = root.Authoring;
        IReadOnlyList<AuthoringDocumentSnapshot> saved = await documents.Repository.Read(cancellation);
        mark?.Invoke("作者仓库读取");
        AuthoringDocumentSnapshot? previous = saved.FirstOrDefault(document => document.DocumentPath == target.DocumentPath);
        string savedRevision = previous?.Revision ?? "";
        if (target.SavedRevision != savedRevision)
            throw new InvalidOperationException("作者文档的保存修订已变化，请重新读取预览来源。");
        IReadOnlyList<AuthoringDocumentSnapshot> view = root is PreviewQuickWebRoot web
            ? documents.Repository.EditingView(saved, documents.Writes(web.EditingView)) : saved;
        AuthoringDocumentSnapshot document = view.FirstOrDefault(item => item.DocumentPath == target.DocumentPath)
            ?? throw new FileNotFoundException($"找不到作者文档 {target.DocumentPath}。");
        TimelineData? timeline = null;
        GraphSource[] graphs;
        switch (target.Entry)
        {
            case PreviewQuickTimelineEntry entry when document.Kind == AuthoringDocumentKind.Timeline &&
                entry.TimelineId == document.Identity:
                timeline = ReadTimeline(document);
                graphs = ReadGraphs(document, timeline);
                break;
            case PreviewQuickGraphEntrypoint entry when IsGraphRoot(document) && entry.GraphId == document.Identity:
                graphs = [ReadGraph(document, document.Kind.RootFile, document.Root)];
                break;
            default:
                throw new ArgumentException("预览入口不属于所选作者文档。");
        }
        PreviewQuickDocumentChoice choice = Choice(document, savedRevision);
        if (target.Entry is PreviewQuickGraphEntrypoint requested && !choice.Entries.Any(option => option.Entry == requested))
            throw new ArgumentException($"图「{choice.DisplayName}」没有入口「{requested.EntryId}」。");
        var sharedGraphs = new StandaloneSharedGraphs(view);
        AuthoringDocumentSnapshot[] callees = sharedGraphs.Closure(graphs.Select(graph => graph.Document)).ToArray();
        var sources = graphs.Concat(callees.Select(callee =>
            new GraphSource(sharedGraphs.Read(callee), callee, callee.Kind.RootFile)))
            .ToDictionary(graph => graph.Document.AuthoringId, StringComparer.Ordinal);
        var owners = sources.Values.Select(graph => graph.Document.VariableOwnerId).ToHashSet(StringComparer.Ordinal);
        var declarations = view.Where(item => item.Kind == AuthoringDocumentKind.Variables && owners.Contains(item.Identity)).ToArray();
        var savedRevisions = saved.ToDictionary(item => item.DocumentPath, item => item.Revision, StringComparer.Ordinal);
        PreviewQuickDocument[] dependencies = callees.Concat(declarations)
            .OrderBy(item => item.DocumentPath, StringComparer.Ordinal).Select(item =>
            {
                string previousRevision = savedRevisions.GetValueOrDefault(item.DocumentPath, "");
                return new PreviewQuickDocument(item.Kind.Id, item.DocumentPath, item.Identity, item.Revision, previousRevision,
                    item.Revision != previousRevision);
            }).ToArray();
        string revision = dependencies.Length == 0 ? document.Revision :
            AuthoringCommits.Revision(string.Join('\n', [document.Revision, .. dependencies.Select(item => item.Revision)]));
        var snapshot = new PreviewQuickDocument(document.Kind.Id, document.DocumentPath, document.Identity,
            document.Revision, savedRevision, document.Revision != savedRevision);
        string kind = root is PreviewQuickWebRoot ? "webEditingView" : "authoringDocument";
        var identity = new PreviewQuickSource(kind, target, revision, null, [snapshot, .. dependencies]);
        PreviewQuickDocumentChoice[] choices = includeDirectory
            ? Choices(saved.Where(item => item.DocumentPath != document.DocumentPath)).Append(choice).ToArray()
            : [choice];
        return new CaptureView(document, choice.DisplayName, timeline, graphs, sources, declarations, identity, choices);
    }

    static bool IsGraphRoot(AuthoringDocumentSnapshot document) =>
        document.Kind == AuthoringDocumentKind.Graph && document.ContentDomain != "macro";

    static IEnumerable<PreviewQuickDocumentChoice> Choices(IEnumerable<AuthoringDocumentSnapshot> view) => view
        .Where(document => document.Kind == AuthoringDocumentKind.Timeline || IsGraphRoot(document))
        .Select(document => Choice(document, document.Revision));

    static PreviewQuickDocumentChoice Choice(AuthoringDocumentSnapshot document, string savedRevision)
    {
        bool timeline = document.Kind == AuthoringDocumentKind.Timeline;
        string name = (string)document.Root[timeline ? "m_Name" : "name"]!;
        PreviewQuickEntryChoice[] entries = timeline ? [new(new PreviewQuickTimelineEntry(document.Identity), name, true)] :
            BtsmtlGraphDocumentJson.ReadEntries(document.Root).Select((entry, index) =>
                new PreviewQuickEntryChoice(new PreviewQuickGraphEntrypoint(document.Identity, entry.EntryId), entry.EntryId, index == 0)).ToArray();
        return new(document.Kind.Id, document.DocumentPath, document.Identity, name, savedRevision, entries);
    }

    sealed class CaptureView(AuthoringDocumentSnapshot document, string label, TimelineData? timeline, GraphSource[] graphs,
        IReadOnlyDictionary<string, GraphSource> sources, AuthoringDocumentSnapshot[] declarations, PreviewQuickSource identity,
        PreviewQuickDocumentChoice[] choices) : IPreviewQuickCapture
    {
        public PreviewQuickSource Identity => identity;
        public string Label => label;
        public string ExecutionContextIdentity => document.Identity;
        public string ContentKey => identity.Revision;
        public string ScopeKey => document.DocumentPath;
        public string SceneApplyUnavailableReason => "作者预览未关联项目场景。";
        public TimelineContractCatalog TimelineContracts => s_TimelineContracts;
        public IReadOnlyList<PreviewQuickSpawn> Spawns => [];
        public PreviewQuickDocumentChoice[] Documents() => choices;
        public PreviewQuickInputPlan[] InputPlans() => [];
        public string GraphOwner(string graphId) => sources[graphId].Owner.DocumentPath;
        public string TimelineOwner(string timelineId) => document.DocumentPath;
        public Task<IPreviewQuickCapture> CaptureSpawn(PreviewQuickSpawn spawn, CancellationToken cancellation) =>
            throw new NotSupportedException("作者路线预览没有项目对象生成。");
        public JObject RoutePayload(TimelineStaticRoute route) => throw new NotSupportedException("作者路线预览无需发布播放器内容。");

        public TimelineData ReadTimeline(string timelineId) => StandalonePreview.ReadTimeline(document);

        StandaloneGraphCompiler CreateCompiler() => new(
            sources.ToDictionary(graph => graph.Key, graph => graph.Value.Document, StringComparer.Ordinal),
            declarations.ToDictionary(item => item.Identity, item => BtsmtlGraphVariableDeclarationsJson.Read(item.Root), StringComparer.Ordinal));

        public IPreviewQuickCompiledContent Compile()
        {
            if (identity.Authoring.Entry is PreviewQuickGraphEntrypoint)
            {
                GraphSource graph = graphs[0];
                var execution = new Lazy<StandaloneGraphExecution>(() =>
                    new(CreateCompiler().Compile(graph.Document, graph.Revision, identity.Revision), TickRate, GraphOwner));
                return new CompiledContent([], (entry, end, cancellation) =>
                    execution.Value.Sample(((PreviewQuickGraphEntrypoint)entry).EntryId, end, cancellation));
            }

            var timelineSources = graphs.ToDictionary(graph => graph.Document.AuthoringId, graph =>
                (IReadOnlyList<TimelineContentDependency>)[new(TimelineGraphBinding.TreeDependencyIdentity(graph.Document.AuthoringId),
                    TimelineGraphBinding.TreeDependencyKind, graph.Path, graph.Revision)], StringComparer.Ordinal);
            TimelineContentDiscoveryResult result = TimelineContentDiscovery.Discover(timeline!, TimelineContracts, new TimelineGraphSourceBindings(timelineSources));
            if (!result.IsValid)
                throw new InvalidDataException(string.Join("\n", result.Errors));
            TimelineContentUnit content = result.Content;
            var timelineExecution = new Lazy<StandaloneTimelineExecution>(() =>
            {
                var compiler = CreateCompiler();
                var programs = graphs.Select(graph => compiler.Compile(graph.Document, graph.Revision, identity.Revision)).ToArray();
                return new(content, identity.Revision, programs, TickRate, GraphOwner);
            });
            return new CompiledContent([content], (_, end, cancellation) =>
                new(end, new PreviewQuickGraphCompleted(timelineExecution.Value.Sample(end, cancellation))));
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
            return ReadGraph(document, file, graph!);
        }).ToArray();
    }

    static GraphSource ReadGraph(AuthoringDocumentSnapshot document, string file, JObject graph) =>
        new(BtsmtlGraphDocumentJson.Read(graph), document, file);

    sealed record GraphSource(BtsmtlGraphDocument Document, AuthoringDocumentSnapshot Owner, string File)
    {
        public string Path => System.IO.Path.Combine(Owner.DirectoryPath, File);
        public string Revision => Owner.FileRevision(File);
    }

    sealed record CompiledContent(IReadOnlyList<TimelineContentUnit> Timelines,
        Func<PreviewQuickEntry, OrchestrationTime, CancellationToken, QuickPreviewGraphObservation> Execute)
        : IPreviewQuickCompiledContent, IQuickPreviewGraphExecution
    {
        public IReadOnlyDictionary<string, OrchestrationStaticQueryInput> Graphs { get; } = new Dictionary<string, OrchestrationStaticQueryInput>();
        public IReadOnlyList<PreviewQuickProgramInput> Programs => [];
        public PreviewQuickPublication Publish(PreviewQuickPublishRequest request) =>
            throw new NotSupportedException("作者路线预览无需发布播放器内容。");

        public QuickPreviewGraphObservation Observe(PreviewQuickEntry entry, OrchestrationTime end, CancellationToken cancellation)
        {
            try
            {
                return Execute(entry, end, cancellation);
            }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException or InvalidDataException)
            {
                return new(Timelines.Count == 0 ? OrchestrationTime.Zero : end, new PreviewQuickGraphFailed(WorkbenchErrors.Explain(error)));
            }
        }
    }
}
