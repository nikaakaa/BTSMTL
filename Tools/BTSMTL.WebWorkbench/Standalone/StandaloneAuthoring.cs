using System.Text.Json;
using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using BTSMTL.Orchestration;
using BTSMTL.Timeline;
using Newtonsoft.Json.Converters;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneAuthoring : IAuthoringDocumentAdapter
{
    static readonly JsonSerializerOptions s_QuickJson = new(JsonSerializerDefaults.Web);
    static readonly Type[] s_FlowNodes = [typeof(BtsmtlEntryFlowNode), typeof(BtsmtlBranchFlowNode)];
    static readonly Type[] s_TimelineTypes = [typeof(TimelineData), typeof(TreeTrack), typeof(TreeClip), typeof(TimelineMarker)];
    static readonly IReadOnlyDictionary<string, string> s_BuiltInNames = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        [nameof(BtsmtlBranchFlowNode)] = "条件分支",
        ["AND"] = "并且",
        ["OR"] = "或者",
        ["NOT"] = "取反",
        ["FloatEqual"] = "小数等于",
        ["FloatNotEqual"] = "小数不等于",
        ["FloatLessThan"] = "小数小于",
        ["FloatLessEqualThan"] = "小数小于等于",
        ["FloatGreaterEqualThan"] = "小数大于等于",
        ["FloatGreaterThan"] = "小数大于",
        ["IntegerEqual"] = "整数等于",
        ["IntegerNotEqual"] = "整数不等于",
        ["IntegerLessThan"] = "整数小于",
        ["IntegerLessEqualThan"] = "整数小于等于",
        ["IntegerGreaterEqualThan"] = "整数大于等于",
        ["IntegerGreaterThan"] = "整数大于",
        ["FloatMultiply"] = "小数相乘",
        ["FloatDivide"] = "小数相除",
        ["FloatSubtract"] = "小数相减",
        ["GraphTextEqualNode"] = "文本等于",
        ["GraphFloatAbsNode"] = "绝对值",
        ["GraphFloatClampNode"] = "限制数值范围",
        ["GraphFloatMoveTowardsNode"] = "数值趋近",
        ["GraphVector3PlanarNode"] = "向量水平分量",
        ["GraphVector3YNode"] = "向量 Y 分量",
        ["GraphVector3ScaleNode"] = "三维向量缩放",
        ["GraphVector2MagnitudeNode"] = "二维向量长度",
        ["GraphVector2NormalizeNode"] = "二维向量归一化",
        ["GraphVector2SubtractNode"] = "二维向量相减",
        ["GraphVector2SignedAngleNode"] = "二维向量有符号夹角",
        ["GraphVector2DotNode"] = "二维向量点积",
        ["GraphVector2CrossNode"] = "二维向量叉积",
        ["GraphQuaternionForwardNode"] = "从旋转取前向",
        ["GraphQuaternionAngleAxisNode"] = "按轴和角度创建旋转",
        ["GraphFloatSelectNode"] = "按条件选数值"
    };
    internal const string TimelineBody = "TimelineBody";
    internal const string TimelineTrigger = "TimelineTrigger";
    const string SharedMacro = "macro";
    static readonly (AuthoringDocumentKind Kind, string Label, Type Type, bool CanCreate)[] s_DocumentTypes =
    [
        (AuthoringDocumentKind.Graph, "图文档", typeof(BtsmtlGraphDocument), true),
        (AuthoringDocumentKind.Timeline, "Timeline", typeof(TimelineData), true),
        (AuthoringDocumentKind.Variables, "变量声明", typeof(BtsmtlGraphVariableDeclarations), false)
    ];

    static readonly (string Id, AuthoringDocumentKind Kind, string Label, Type Type)[] s_DraftTypes = s_DocumentTypes
        .Where(type => type.CanCreate).Select(type => (type.Kind.Id, type.Kind, type.Label, type.Type))
        .Append((SharedMacro, AuthoringDocumentKind.Graph, "共享子图", typeof(BtsmtlGraphDocument))).ToArray();

    readonly StandaloneNodeCatalog m_ProjectNodes;
    readonly (string Name, string Label, string Kind, string? ClrType, string Category)[] m_NodeTypes;

    public StandaloneAuthoring(string workspace, string? nodeCatalog)
    {
        m_ProjectNodes = new(nodeCatalog, type => BtsmtlNativeValueNodeCatalog.TryGet(type, out _) ||
            s_FlowNodes.Any(node => node.Name == type) || s_TimelineTypes.Any(node => node.Name == type || node.FullName == type) ||
            BtsmtlGraphDocumentViews.MacroNodeRole(type) != CompileNodeRole.Leaf || StandaloneVariableNodeType.All.ContainsKey(type));
        m_NodeTypes = BtsmtlNativeValueNodeCatalog.All.Select(node => (Name: node.NodeTypeName, Label: NodeName(node.NodeTypeName),
                Kind: node.Kind, ClrType: (string?)null, Category: "数值"))
            .Concat(s_FlowNodes.Where(type => type != typeof(BtsmtlEntryFlowNode))
                .Select(type => (Name: type.Name, Label: NodeName(type.Name), Kind: "flow", ClrType: type.FullName, Category: "流程")))
            .Append((StandaloneMacroAuthoring.CallType, AuthoringSharedGraphs.CallLabel, "flow", typeof(BtsmtlMacroCallNode).FullName, "子图"))
            .Concat(StandaloneVariableNodeType.All.Select(item => (item.Key, item.Value.DisplayName, "flow", item.Value.Type.FullName, "变量")))
            .Concat(m_ProjectNodes.Nodes.Select(node => (node.Type, node.Name, "project", (string?)null, node.Category)))
            .ToArray();
        MacroInterfaces = new(m_ProjectNodes.ValueTypeIds.ToArray(), owner => GraphFiles(owner.Kind, owner.Files.Keys),
            PortDefault, m_ProjectNodes.StorageType);
        Documents = new(workspace, this, (before, after, writes) =>
            StandaloneGraphReferences.ValidateSave(before, after, writes, MacroInterfaces,
                (graph, shared) => PortReader(graph, after, shared),
                (graph, location) => m_ProjectNodes.ValidateGraph(graph, location, MacroInterfaces)));
    }

    public AuthoringDocumentService Documents { get; }
    internal AuthoringMacroInterfaces MacroInterfaces { get; }

    public IReadOnlyList<AuthoringDocumentType> DocumentTypes { get; } = s_DocumentTypes.Select(item =>
        new AuthoringDocumentType(item.Kind.Id, item.Label, item.Type, item.Kind.Directory, item.Kind.RootFile)).ToArray();

    public Type? AuthoringType(AuthoringDocumentSnapshot document) => s_DocumentTypes.SingleOrDefault(item => item.Kind == document.Kind).Type;

    public IReadOnlyDictionary<string, string> StorageRoles(Type authoringType) => authoringType == typeof(BtsmtlGraphDocument)
        ? new Dictionary<string, string> { ["displayName"] = "name" }
        : authoringType == typeof(TimelineData) ? new Dictionary<string, string> { ["displayName"] = "m_Name" }
        : new Dictionary<string, string>();

    public IReadOnlyList<AuthoringDocumentElement> DeclaredElements(AuthoringDocumentSnapshot owner) => [];

    public string? DefaultEntry(AuthoringDocumentSnapshot document) => document.Kind == AuthoringDocumentKind.Graph ||
        document.Kind == AuthoringDocumentKind.Timeline ? document.Identity : null;

    public JToken? StorageShape(Type authoringType) => null;

    public Task<AuthoringQueryResult> CreationOptions() => Task.FromResult(new AuthoringQueryResult(new JObject
    {
        ["stage"] = "creation-catalog",
        ["availability"] = Available(),
        ["types"] = new JArray(s_DraftTypes.Select(type =>
        {
            var roles = StorageRoles(type.Type);
            var configuration = new JObject { [roles["displayName"]] = "" };
            var item = new JObject
            {
                ["type"] = type.Id, ["displayName"] = type.Label, ["rootType"] = type.Type.FullName,
                ["roles"] = JObject.FromObject(roles), ["reference"] = false, ["configuration"] = configuration
            };
            if (type.Id == SharedMacro)
                MacroInterfaces.DescribeCreation(item);
            return item;
        }))
    }));

    public Task<AuthoringQueryResult> Create(AuthoringDocumentCreationRequest input)
    {
        var type = s_DraftTypes.FirstOrDefault(type => type.Id == input.Type);
        if (type.Kind is null)
            throw new ArgumentException($"独立工作区没有文档创建类型「{input.Type}」。");
        var request = AuthoringJsonText.Parse(input.Parameters.GetRawText());
        var configuration = (JObject?)request["configuration"];
        string? name = ((string?)configuration?[StorageRoles(type.Type)["displayName"]])?.Trim();
        if (string.IsNullOrEmpty(name))
            throw new ArgumentException("请输入作者文档名称。");

        string identity;
        JObject root;
        PreviewQuickEntry? previewEntry = null;
        JToken? variables = null;
        if (type.Kind == AuthoringDocumentKind.Graph)
        {
            const string entryId = "start";
            var graph = input.Type == SharedMacro ? CreateMacro(name, configuration!) : CreateGraph(name, [entryId]);
            identity = graph.Identity;
            if (input.Type != SharedMacro)
                previewEntry = new PreviewQuickGraphEntrypoint(identity, entryId);
            root = graph.Value;
            root["layout"] = graph.Layout;
            variables = graph.Variables;
        }
        else
        {
            TimelineData timeline = TimelineData.CreateDefault(name);
            identity = timeline.AuthoringId;
            previewEntry = new PreviewQuickTimelineEntry(identity);
            root = TimelineJson.Write(timeline, FieldWriter());
        }

        var draft = new JObject
        {
            ["stage"] = "draft", ["rootFile"] = type.Kind.RootFile, ["documentPath"] = $"{type.Kind.Directory}/{identity}",
            ["identity"] = identity, ["name"] = name, ["availability"] = Available(), ["variables"] = variables,
            ["files"] = new JArray(new JObject { ["path"] = type.Kind.RootFile, ["content"] = AuthoringJsonText.Text(root) })
        };
        if (previewEntry is not null)
            draft["previewEntry"] = AuthoringJsonText.Parse(JsonSerializer.Serialize(previewEntry, s_QuickJson));
        return Task.FromResult(new AuthoringQueryResult(draft));
    }

    static JObject Available() => new() { ["available"] = true, ["reason"] = null };

    public AuthoringDocumentWrite[] PrepareSave(string workspace, AuthoringDocumentWrite[] writes,
        IReadOnlyList<AuthoringDocumentSnapshot> documents, AuthoringDocumentEditingView request) => writes.Select(write =>
    {
        if (write.IsDeletion || write.Kind != AuthoringDocumentKind.Graph && write.Kind != AuthoringDocumentKind.Timeline)
            return write;
        AuthoringDocumentSnapshot? saved = documents.FirstOrDefault(document => document.DirectoryPath == write.DirectoryPath);
        var files = new Dictionary<string, string>(write.Files, StringComparer.Ordinal);
        foreach (string file in GraphFiles(write.Kind, write.Files.Keys))
            files[file] = AuthoringDocumentService.NormalizeGraphFile(saved, file, files[file]);
        return new AuthoringDocumentWrite(write.Kind, write.DirectoryPath, write.ExpectedRevision, files);
    }).ToArray();

    public async Task<AuthoringQueryResult> Referrers(string path, SkillAuthoringReferenceQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        if (string.IsNullOrEmpty(input.Identity) || input.Target is not null)
            throw new ArgumentException("独立工作台的引用者查询需要共享子图身份。");
        IReadOnlyList<AuthoringDocumentSnapshot> workspace = await Documents.Capture(input.EditingView);
        AuthoringDocumentSnapshot target = FindDocument(workspace, path);
        if (!AuthoringMacroInterfaces.IsShared(target) || target.Identity != input.Identity)
            throw new ArgumentException($"共享子图「{input.Identity}」不属于「{path}」。");
        JObject page = AuthoringQueryPage.Slice(StandaloneGraphReferences.Referrers(workspace, target.Identity), input.Offset, input.Limit);
        page["identity"] = target.Identity;
        page["target"] = null;
        page["complete"] = true;
        page["unresolved"] = new JArray();
        return new(page);
    }

    public JToken VariableTypeChoices() => AuthoringVariableChoices.Describe([], []);

    public async Task<AuthoringQueryResult> Document(string path, AuthoringDocumentProjectionQuery input)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> captured = await Documents.Capture(input.EditingView);
        AuthoringDocumentSnapshot document = FindDocument(captured, path);
        JObject? layout = document.Files.ContainsKey("layout.json") ? document.Read("layout.json") : null;
        BtsmtlGraphVariableKinds variableKinds = VariableKinds(captured);
        var sharedGraphs = new AuthoringSharedGraphs(captured);
        var relations = new List<object>();
        var dependencies = new HashSet<AuthoringDocumentSnapshot>();
        AuthoringGraphProjection[] graphs = GraphFiles(document.Kind, document.Files.Keys)
            .Select(file => ProjectGraph(document, file, layout, variableKinds, sharedGraphs, relations, dependencies)).ToArray();
        AuthoringDocumentReadRevision[] dependencyReads = AuthoringDocumentService.GraphDependencies(captured,
            graphs.Select(graph => graph.VariableOwnerId), dependencies, input.EditingView);
        var source = AuthoringQueryResults.ProjectionSource(Documents, document, input.ReadSources(), []);
        return new(new
        {
            skill = document.DocumentPath, programId = DefaultEntry(document),
            sourceRevision = document.Revision, inputRevision = document.Revision, tickRate = StandalonePreview.TickRate,
            graphs, relations, sources = new[] { source }, dependencyReads,
            elements = JsonSerializer.Deserialize<JsonElement>(AuthoringJsonText.Compact(Documents.Elements([document], null)))
        });
    }

    public Task<AuthoringQueryResult> Types(string path, string? search, SkillAuthoringPageQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        var nodes = m_NodeTypes.Where(node => search is null || node.Name.Contains(search, StringComparison.OrdinalIgnoreCase) ||
                node.Label.Contains(search, StringComparison.OrdinalIgnoreCase) || node.Category.Contains(search, StringComparison.OrdinalIgnoreCase))
            .Select(node => new JObject
            {
                ["type"] = node.Name, ["displayName"] = node.Label, ["clrType"] = node.ClrType,
                ["kind"] = node.Kind, ["family"] = "flow", ["hidden"] = false,
                ["category"] = node.Category, ["timelineDomains"] = null
            });
        return Task.FromResult(new AuthoringQueryResult(AuthoringQueryPage.Slice(nodes, input.Offset, input.Limit)));
    }

    public async Task<AuthoringQueryResult> Type(string path, SkillAuthoringTypeQuery input)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> captured = await Documents.Capture(input.EditingView);
        AuthoringDocumentSnapshot document = FindDocument(captured, path);
        return new(DescribeType(input.Type, input.Configuration, document.Revision, input.Offset, input.Limit,
            new AuthoringSharedGraphs(captured)));
    }

    public Task<AuthoringQueryResult> Configuration(SkillAuthoringConfigurationQuery input) =>
        Task.FromResult(new AuthoringQueryResult(DescribeType(input.Type, input.Configuration, string.Empty, input.Offset, input.Limit)));

    public async Task<AuthoringQueryResult> Elements(string path, AuthoringElementsQuery input)
    {
        JObject elements = TimelineElements();
        AuthoringDocumentSnapshot document = FindDocument(await Documents.Capture(input.EditingView), path);
        if (document.ContentDomain == SharedMacro)
            elements["anchors"] = new JObject
            {
                [document.Identity] = new JArray(((JArray)document.Root["allNodes"]!).OfType<JObject>()
                    .Where(node => BtsmtlGraphDocumentViews.MacroNodeRole((string)node["type"]!) is
                        CompileNodeRole.MacroInput or CompileNodeRole.MacroOutput)
                    .Select(node =>
                    {
                        string type = (string)node["type"]!;
                        var position = type == nameof(BtsmtlMacroInputNode)
                            ? BtsmtlMacroDefaults.DefaultInputPosition : BtsmtlMacroDefaults.DefaultOutputPosition;
                        return new JObject { ["kind"] = type, ["type"] = type, ["uid"] = node["UID"],
                            ["x"] = position.X, ["y"] = position.Y };
                    }))
            };
        return new(elements);
    }

    static JObject TimelineElements()
    {
        var track = new TreeTrack();
        var clip = new TreeClip();
        var timeline = TimelineData.CreateDefault(null);
        var marker = new TimelineMarker();
        var fieldValue = FieldWriter();
        JObject Element(object instance, string? kind) => new()
        {
            ["kind"] = kind, ["clrType"] = instance.GetType().FullName, ["shape"] = null,
            ["value"] = new JObject(TimelineJson.StoredFields(instance.GetType())
                .Select(field => new JProperty(field.Key, fieldValue(field.Value.GetValue(instance), field.Value.FieldType))))
        };
        JObject typedTrack = Element(track, track.ContractKind);
        typedTrack["value"]![TimelineJson.ContractKindMember] = track.ContractKind;
        JObject typedClip = Element(clip, clip.ContractKind);
        typedClip["value"]![TimelineJson.ContractKindMember] = clip.ContractKind;
        return new JObject
        {
            ["availability"] = Available(),
            ["graphs"] = new JArray(
                GraphTemplate(TimelineBody, [TimelineGraphBinding.RootEntry, TimelineGraphBinding.EnableEntry,
                    TimelineGraphBinding.DisableEntry, TimelineGraphBinding.DestroyEntry]),
                GraphTemplate(TimelineTrigger, [TimelineGraphBinding.EnableEntry])),
            ["anchors"] = new JObject(), ["flowOutputs"] = new JArray(),
            ["state"] = null, ["transition"] = null, ["blackboard"] = null,
            ["referenceNodes"] = new JArray(),
            ["timeline"] = new JObject { ["kind"] = null, ["clrType"] = typeof(TimelineData).FullName,
                ["value"] = TimelineJson.Write(timeline, fieldValue), ["shape"] = null },
            ["tracks"] = new JArray(AuthoringTimelineTemplates.Track(typedTrack, TreeTimelineDefinition.Track)),
            ["clips"] = new JArray(AuthoringTimelineTemplates.Clip(typedClip, clip, TreeTimelineDefinition.Clip, null)),
            ["marker"] = Element(marker, null),
            ["previewInput"] = null
        };
    }

    static Func<object?, Type, JToken> FieldWriter()
    {
        var serializer = new Newtonsoft.Json.JsonSerializer();
        serializer.Converters.Add(new StringEnumConverter());
        return (value, _) => value is null ? JValue.CreateNull() : JToken.FromObject(value, serializer);
    }

    static JObject GraphTemplate(string role, string[] hooks)
    {
        var graph = CreateGraph(role, hooks);
        graph.Value["Role"] = role;
        return new JObject
        {
            ["role"] = role, ["seed"] = "Anchors", ["ownership"] = null, ["requiredContext"] = new JArray(),
            ["variables"] = graph.Variables, ["layout"] = graph.Layout, ["value"] = graph.Value
        };
    }

    sealed record GraphDraft(string Identity, JObject Value, JObject Layout, JObject Variables);
    sealed record NodeSeed(string Type, string Name, double X, double Y);

    static GraphDraft CreateGraph(string name, string[] hooks)
    {
        GraphDraft draft = CreateGraphDraft(name, "graph", hooks.Select((hook, index) =>
            new NodeSeed(nameof(BtsmtlEntryFlowNode), hook, 0, index * 130)));
        draft.Value["EntryDeclarations"] = BtsmtlGraphDocumentJson.WriteEntries(draft.Value["allNodes"]!.Select(node =>
            new BtsmtlGraphEntryDeclaration((string)node["_name"]!, (string)node["UID"]!, OrchestrationExecutionContract.Complete)));
        return draft;
    }

    GraphDraft CreateMacro(string name, JObject configuration)
    {
        var input = BtsmtlMacroDefaults.DefaultInputPosition;
        var output = BtsmtlMacroDefaults.DefaultOutputPosition;
        GraphDraft draft = CreateGraphDraft(name, SharedMacro,
            [new(nameof(BtsmtlMacroInputNode), "子图输入", input.X, input.Y),
             new(nameof(BtsmtlMacroOutputNode), "子图输出", output.X, output.Y)]);
        draft.Value["Ownership"] = "Shared";
        MacroInterfaces.ConfigureDraft(draft.Value, configuration, BtsmtlMacroDefaults.CreateDefaultInputInterface(), []);
        return draft;
    }

    static GraphDraft CreateGraphDraft(string name, string domain, IEnumerable<NodeSeed> seeds)
    {
        string id = Guid.NewGuid().ToString("N");
        var nodes = seeds.Select(seed => (Seed: seed, Id: Guid.NewGuid().ToString("N"))).ToArray();
        var layout = new JObject { ["allNodes"] = new JObject(nodes.Select(node =>
            new JProperty(node.Id, new JObject { ["position"] = new JObject { ["x"] = node.Seed.X, ["y"] = node.Seed.Y } }))) };
        var graph = new JObject
        {
            ["AuthoringId"] = id, ["ContentRevision"] = Guid.NewGuid().ToString("N"), ["name"] = name,
            ["m_ContentDomain"] = domain, ["Domains"] = new JArray(), ["VariableOwnerId"] = id,
            ["EntryDeclarations"] = new JArray(), ["layout"] = new JObject(),
            ["allNodes"] = new JArray(nodes.Select(node => new JObject
            {
                ["UID"] = node.Id, ["type"] = node.Seed.Type, ["_name"] = node.Seed.Name,
                ["_inputPortValues"] = new JObject(), ["outConnections"] = new JArray()
            }))
        };
        var variables = BtsmtlGraphVariableDeclarationsJson.Write(new BtsmtlGraphVariableDeclarations(id, Guid.NewGuid().ToString("N"), []));
        return new(id, graph, layout, variables);
    }

    public async Task<AuthoringQueryResult> Fields(string path, SkillAuthoringNodeQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        var (graph, node, captured) = await ReadNode(path, input);
        string type = (string)node["type"]!;
        IEnumerable<JObject> fields = type == StandaloneMacroAuthoring.CallType
            ? MacroFields(graph, node, captured)
            : StandaloneVariableNodeType.All.TryGetValue(type, out var variable)
                ? variable.Fields(node, ReadVariables(captured, graph.VariableOwnerId))
                : m_ProjectNodes.Find(type) is { } projectNode ? StandaloneNodeCatalog.DescribeParameters(projectNode, node) : [];
        return new(AuthoringQueryPage.Slice(fields, input.Offset, input.Limit));
    }

    IEnumerable<JObject> MacroFields(BtsmtlGraphDocument graph, JObject node, IReadOnlyList<AuthoringDocumentSnapshot> captured)
    {
        var shared = new AuthoringSharedGraphs(captured);
        return StandaloneMacroAuthoring.Fields(graph, node, shared, MacroInterfaces, PortReader(graph, captured, shared));
    }

    public async Task<AuthoringQueryResult> Ports(string path, SkillAuthoringNodeQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        var (graph, node, captured) = await ReadNode(path, input);
        return new(AuthoringQueryPage.Slice(DescribePorts(NodePorts((string)node["type"]!, node,
            VariableKinds(captured), graph, new(captured)), (JObject)node["_inputPortValues"]!), input.Offset, input.Limit));
    }

    async Task<(BtsmtlGraphDocument Graph, JObject Node, IReadOnlyList<AuthoringDocumentSnapshot> Documents)> ReadNode(
        string path, SkillAuthoringNodeQuery input)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> captured = await Documents.Capture(input.EditingView);
        AuthoringDocumentSnapshot document = FindDocument(captured, path);
        string pathToGraph = document.Kind == AuthoringDocumentKind.Graph ? document.Kind.RootFile : $"graphs/{input.GraphId}.json";
        BtsmtlGraphDocument graph = BtsmtlGraphDocumentJson.Read(document.Read(pathToGraph));
        if (graph.AuthoringId != input.GraphId)
            throw new ArgumentException($"图 {input.GraphId} 不属于文档 {path}。");
        return (graph, graph.Node(input.NodeId).Json(), captured);
    }

    static BtsmtlGraphVariableDeclarations? ReadVariables(IReadOnlyList<AuthoringDocumentSnapshot> captured, string ownerId)
    {
        var document = captured.FirstOrDefault(item => item.Kind == AuthoringDocumentKind.Variables && item.Identity == ownerId);
        return document is null ? null : BtsmtlGraphVariableDeclarationsJson.Read(document.Root);
    }

    static BtsmtlGraphVariableKinds VariableKinds(IReadOnlyList<AuthoringDocumentSnapshot> captured)
    {
        var owners = new Dictionary<string, BtsmtlGraphVariableDeclarations?>(StringComparer.Ordinal);
        return new(ownerId =>
        {
            if (!owners.TryGetValue(ownerId, out var owner))
                owners.Add(ownerId, owner = ReadVariables(captured, ownerId));
            return owner;
        });
    }

    internal static AuthoringDocumentSnapshot FindDocument(IEnumerable<AuthoringDocumentSnapshot> documents, string path) =>
        documents.FirstOrDefault(document => document.DocumentPath == path)
        ?? throw new FileNotFoundException($"找不到作者文档 {path}。");

    internal static IEnumerable<string> GraphFiles(AuthoringDocumentKind kind, IEnumerable<string> files) =>
        kind == AuthoringDocumentKind.Graph ? [kind.RootFile] : kind == AuthoringDocumentKind.Timeline
            ? files.Where(file => file.StartsWith("graphs/", StringComparison.Ordinal) && file.EndsWith(".json", StringComparison.Ordinal)) : [];

    internal static string DocumentName(AuthoringDocumentSnapshot document) =>
        (string)document.Root[document.Kind == AuthoringDocumentKind.Timeline ? "m_Name" : "name"]!;

    AuthoringGraphProjection ProjectGraph(AuthoringDocumentSnapshot document, string file, JObject? layout,
        BtsmtlGraphVariableKinds variableKinds, AuthoringSharedGraphs sharedGraphs, List<object> relations,
        HashSet<AuthoringDocumentSnapshot> dependencies)
    {
        JObject stored = document.Read(file);
        BtsmtlGraphDocument graph = BtsmtlGraphDocumentJson.Read(stored);
        string route = "graph:" + graph.AuthoringId;
        var projection = new AuthoringGraphProjection(AuthoringGraphProjection.DocumentActor, graph.AuthoringId,
            graph.ContentRevision, graph.AuthoringId, graph.Name, graph.IsMacro ? "Subgraph" : (string?)stored["Role"], [], [], [], [])
        {
            Owner = document.DocumentPath, OwnerName = DocumentName(document), File = file,
            AuthoringPath = route, ContentDomain = graph.ContentDomain, Domains = graph.Domains.ToArray(),
            VariableOwnerId = graph.VariableOwnerId,
            MacroInterface = AuthoringMacroInterfaces.IsShared(document) ? MacroInterfaces.Describe(graph) : null,
            EntryAuthoring = graph.IsMacro ? null : new(nameof(BtsmtlEntryFlowNode),
                document.Kind == AuthoringDocumentKind.Graph ? (int)OrchestrationExecutionContract.Complete : null)
        };
        JToken? positions = (file == document.Kind.RootFile ? stored["layout"] : layout?[graph.AuthoringId])?["allNodes"];
        projection.AddFlow((JArray)stored["allNodes"]!, node =>
        {
            string id = (string)node["UID"]!;
            string type = (string)node["type"]!;
            JToken? position = positions?[id]?["position"];
            var callee = type == StandaloneMacroAuthoring.CallType
                ? sharedGraphs.Owner((string?)node[BtsmtlGraphDocumentNode.CalleeMember]) : null;
            string label = type == StandaloneMacroAuthoring.CallType
                ? (string?)callee?.Root["name"] ?? AuthoringSharedGraphs.CallLabel : NodeName(type);
            var result = new AuthoringGraphNode(id, (string?)node["_name"] ?? label, type, route,
                position is null ? null : new((double)position["x"]!, (double)position["y"]!), node.Path);
            if (callee is not null)
            {
                relations.Add(StandaloneMacroAuthoring.Relation(projection, result, callee));
                dependencies.Add(callee);
            }
            return result;
        }, node => NodePorts((string)node["type"]!, node, variableKinds, graph, sharedGraphs).Select(port => new AuthoringGraphPort((string)node["UID"]!,
            port.Id, port.DisplayName, port.IsInput ? "input" : "output", port.IsFlow, PortType(port), route,
            port.ObjectKind?.Id, port.ObjectKind?.DisplayName, AcceptedObjectKinds(port), m_ProjectNodes.ProjectStorageName(port.ValueTypeId))),
            token => token.Path);
        return projection.Complete();
    }

    string NodeName(string type) => m_ProjectNodes.Find(type)?.Name ?? s_BuiltInNames.GetValueOrDefault(type) ??
        (StandaloneVariableNodeType.All.TryGetValue(type, out var variable) ? variable.DisplayName : type);

    IReadOnlyList<GraphNodePort> NodePorts(string type, JObject source, BtsmtlGraphVariableKinds? variables = null,
        BtsmtlGraphDocument? graph = null, AuthoringSharedGraphs? sharedGraphs = null)
    {
        if (BtsmtlNativeValueNodeCatalog.TryGet(type, out BtsmtlNativeValueNodeDefinition definition))
            return definition.Ports;
        CompileNodeRole role = BtsmtlGraphDocumentViews.MacroNodeRole(type);
        if (role == CompileNodeRole.MacroCall)
            return sharedGraphs?.CallPorts((string?)source[BtsmtlGraphDocumentNode.CalleeMember]) ?? [];
        if (role is CompileNodeRole.MacroInput or CompileNodeRole.MacroOutput)
            return BtsmtlGraphDocumentViews.MacroPorts(role, graph);
        return m_ProjectNodes.Find(type)?.Ports ?? GraphNodePortShapes.Of(FlowDefinition(type, source) ??
            throw new ArgumentException($"节点目录未声明类型「{type}」。请确认启动时使用了该项目的 NodeCatalog。"), variables: variables);
    }

    Func<BtsmtlGraphDocumentNode, IReadOnlyList<GraphNodePort>> PortReader(BtsmtlGraphDocument graph,
        IReadOnlyList<AuthoringDocumentSnapshot> captured, AuthoringSharedGraphs shared)
    {
        var variables = VariableKinds(captured);
        return node => NodePorts(node.TypeName, node.Json(), variables, graph, shared);
    }

    internal static object? FlowDefinition(string type, JObject source)
    {
        if (StandaloneVariableNodeType.All.TryGetValue(type, out var variable))
            return variable.Create(source);
        Type? flow = s_FlowNodes.FirstOrDefault(candidate => candidate.Name == type);
        return flow is null ? null : Activator.CreateInstance(flow);
    }

    static string[]? AcceptedObjectKinds(GraphNodePort port) => port is { IsInput: true, ObjectKind: { } target }
        ? OrchestrationObjectKinds.All.Where(kind => kind.IsAssignableTo(target)).Select(kind => kind.Id).ToArray()
        : null;

    JToken PortDefault(GraphNodePort port) => port.HasDefault
        ? port.DefaultValue is JToken json ? json.DeepClone() : JToken.FromObject(port.DefaultValue)
        : BtsmtlGraphVariableDeclarationsJson.CreateDefault(m_ProjectNodes.StorageType(port.ValueTypeId));

    string PortType(GraphNodePort port) => port.IsFlow ? "Flow" : m_ProjectNodes.IsProjectType(port.ValueTypeId)
        ? port.ValueTypeId : CompileValueTypes.ClrType(m_ProjectNodes.StorageType(port.ValueTypeId)).Name;

    IEnumerable<JObject> DescribePorts(IEnumerable<GraphNodePort> ports, JObject inputs) => ports.Select(port => new JObject
    {
        ["direction"] = port.IsInput ? "input" : "output",
        ["port"] = new JObject
        {
            ["ID"] = port.Id, ["name"] = port.DisplayName, ["type"] = PortType(port),
            ["storageType"] = m_ProjectNodes.ProjectStorageName(port.ValueTypeId),
            ["objectKind"] = port.ObjectKind?.Id, ["objectKindName"] = port.ObjectKind?.DisplayName,
            ["acceptedObjectKinds"] = AcceptedObjectKinds(port) is { } kinds ? new JArray(kinds) : null,
            ["serializedValue"] = port.IsInput && !port.IsFlow ? inputs[port.Id] : null
        }
    });

    JObject DescribeType(string type, JsonElement? edited, string revision, int offset, int limit,
        AuthoringSharedGraphs? sharedGraphs = null)
    {
        AuthoringQueryPage.Require(offset, limit);
        JObject configuration = edited is { } value ? AuthoringJsonText.Parse(value.GetRawText()) : new();
        StandaloneNodeCatalog.Node? projectNode = m_ProjectNodes.Find(type);
        if (projectNode is not null)
            StandaloneNodeCatalog.InitializeParameters(projectNode, configuration);
        if (StandaloneVariableNodeType.All.TryGetValue(type, out var variable))
            variable.Initialize(configuration);
        if (type == StandaloneMacroAuthoring.CallType)
            configuration[BtsmtlGraphDocumentNode.CalleeMember] ??= JValue.CreateNull();
        IReadOnlyList<GraphNodePort> ports = s_TimelineTypes.Any(value => value.FullName == type || value.Name == type)
            ? [] : NodePorts(type, configuration, sharedGraphs: sharedGraphs);
        if (configuration["_inputPortValues"] is not JObject inputs)
            configuration["_inputPortValues"] = inputs = new JObject();
        foreach (GraphNodePort port in ports.Where(port => port.IsInput && !port.IsFlow))
            if (!inputs.ContainsKey(port.Id))
                inputs[port.Id] = PortDefault(port);
        JObject describedPorts = AuthoringQueryPage.Slice(DescribePorts(ports, inputs), offset, limit);
        describedPorts["availability"] = new JObject { ["available"] = true, ["reason"] = null };
        return new()
        {
            ["type"] = type, ["sourceRevision"] = revision, ["authoringRevision"] = null,
            ["inputKind"] = null, ["configuration"] = configuration,
            ["fields"] = AuthoringQueryPage.Slice(projectNode is null ? [] : StandaloneNodeCatalog.DescribeParameters(projectNode, configuration),
                offset, limit), ["ports"] = describedPorts
        };
    }
}
