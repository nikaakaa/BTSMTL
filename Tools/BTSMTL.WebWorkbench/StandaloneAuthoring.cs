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
    internal const string TimelineBody = "TimelineBody";
    internal const string TimelineTrigger = "TimelineTrigger";
    static readonly (AuthoringDocumentKind Kind, string Label, Type Type, bool CanCreate)[] s_DocumentTypes =
    [
        (AuthoringDocumentKind.Graph, "图文档", typeof(BtsmtlGraphDocument), true),
        (AuthoringDocumentKind.Timeline, "Timeline", typeof(TimelineData), true),
        (AuthoringDocumentKind.Variables, "变量声明", typeof(BtsmtlGraphVariableDeclarations), false)
    ];

    public StandaloneAuthoring(string workspace) => Documents = new(workspace, this);

    public AuthoringDocumentService Documents { get; }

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
        ["types"] = new JArray(s_DocumentTypes.Where(type => type.CanCreate).Select(type =>
        {
            var roles = StorageRoles(type.Type);
            return new JObject
            {
                ["type"] = type.Kind.Id, ["displayName"] = type.Label, ["rootType"] = type.Type.FullName,
                ["roles"] = JObject.FromObject(roles), ["reference"] = false,
                ["configuration"] = new JObject { [roles["displayName"]] = "" }
            };
        }))
    }));

    public Task<AuthoringQueryResult> Create(AuthoringDocumentCreationRequest input)
    {
        var type = s_DocumentTypes.FirstOrDefault(type => type.CanCreate && type.Kind.Id == input.Type);
        if (type.Kind is null)
            throw new ArgumentException($"独立工作区没有文档创建类型「{input.Type}」。");
        var request = AuthoringJsonText.Parse(input.Parameters.GetRawText());
        string? name = ((string?)request["configuration"]?[StorageRoles(type.Type)["displayName"]])?.Trim();
        if (string.IsNullOrEmpty(name))
            throw new ArgumentException("请输入作者文档名称。");

        string identity;
        JObject root;
        PreviewQuickEntry previewEntry;
        JToken? variables = null;
        if (type.Kind == AuthoringDocumentKind.Graph)
        {
            const string entryId = "start";
            var graph = CreateGraph(name, [entryId]);
            identity = graph.Identity;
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

        return Task.FromResult(new AuthoringQueryResult(new JObject
        {
            ["stage"] = "draft", ["rootFile"] = type.Kind.RootFile, ["documentPath"] = $"{type.Kind.Directory}/{identity}",
            ["identity"] = identity, ["name"] = name, ["availability"] = Available(), ["variables"] = variables,
            ["previewEntry"] = AuthoringJsonText.Parse(JsonSerializer.Serialize(previewEntry, s_QuickJson)),
            ["files"] = new JArray(new JObject { ["path"] = type.Kind.RootFile, ["content"] = AuthoringJsonText.Text(root) })
        }));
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
        {
            string? text = saved?.Files.GetValueOrDefault(file);
            if (text == write.Files[file]) continue;
            JObject edited = AuthoringJsonText.Parse(write.Files[file]);
            BtsmtlGraphDocument graph = BtsmtlGraphDocumentJson.Read(text is null ? edited : AuthoringJsonText.Parse(text));
            if (text is not null) graph.Replace(edited);
            files[file] = AuthoringJsonText.Text(BtsmtlGraphDocumentJson.Write(graph));
        }
        return new AuthoringDocumentWrite(write.Kind, write.DirectoryPath, write.ExpectedRevision, files);
    }).ToArray();

    public JToken VariableTypeChoices() => AuthoringVariableChoices.Describe([], []);

    public async Task<AuthoringQueryResult> Document(string path, SkillAuthoringPageQuery input)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> captured = await Documents.Capture(input.EditingView);
        AuthoringDocumentSnapshot document = FindDocument(captured, path);
        JObject? layout = document.Files.ContainsKey("layout.json") ? document.Read("layout.json") : null;
        BtsmtlGraphVariableKinds variableKinds = VariableKinds(captured);
        AuthoringGraphProjection[] graphs = GraphFiles(document.Kind, document.Files.Keys)
            .Select(file => ProjectGraph(document, file, layout, variableKinds)).ToArray();
        SkillAuthoringFile[] files = document.Files.OrderBy(file => file.Key, StringComparer.Ordinal)
            .Select(file => new SkillAuthoringFile(file.Key, file.Value)).ToArray();
        var source = new SkillAuthoringSnapshot(document.DocumentPath, document.Revision, files, files,
            AuthoringQueryResults.Documents(Documents, [document])[0]);
        return new(new
        {
            skill = document.DocumentPath, programId = DefaultEntry(document),
            sourceRevision = document.Revision, inputRevision = document.Revision, tickRate = StandalonePreview.TickRate,
            graphs, relations = Array.Empty<object>(), sources = new[] { source },
            elements = JsonSerializer.Deserialize<JsonElement>(AuthoringJsonText.Compact(Documents.Elements(captured, null)))
        });
    }

    public Task<AuthoringQueryResult> Types(string path, string? search, SkillAuthoringPageQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        var nodes = BtsmtlNativeValueNodeCatalog.All.Select(node => (Name: node.NodeTypeName, Label: node.NodeTypeName,
                Kind: node.Kind, ClrType: (string?)null, Category: "数值"))
            .Concat(s_FlowNodes.Where(type => type != typeof(BtsmtlEntryFlowNode))
                .Select(type => (Name: type.Name, Label: type.Name, Kind: "flow",
                ClrType: type.FullName, Category: "流程")))
            .Concat(StandaloneVariableNodeType.All.Select(item => (Name: item.Key, Label: item.Value.DisplayName,
                Kind: "flow", ClrType: item.Value.Type.FullName, Category: "变量")))
            .Where(node => search is null || node.Name.Contains(search, StringComparison.OrdinalIgnoreCase) ||
                node.Label.Contains(search, StringComparison.OrdinalIgnoreCase))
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
        AuthoringDocumentSnapshot document = FindDocument(await Documents.Capture(input.EditingView), path);
        return new(DescribeType(input.Type, input.Configuration, document.Revision, input.Offset, input.Limit));
    }

    public Task<AuthoringQueryResult> Configuration(SkillAuthoringConfigurationQuery input) =>
        Task.FromResult(new AuthoringQueryResult(DescribeType(input.Type, input.Configuration, string.Empty, input.Offset, input.Limit)));

    public Task<AuthoringQueryResult> Elements(string path, AuthoringElementsQuery input) =>
        Task.FromResult(new AuthoringQueryResult(TimelineElements()));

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

    static (string Identity, JObject Value, JObject Layout, JObject Variables) CreateGraph(string name, string[] hooks)
    {
        string id = Guid.NewGuid().ToString("N");
        var entries = hooks.Select(hook => (Hook: hook, Id: Guid.NewGuid().ToString("N"))).ToArray();
        var layout = new JObject { ["allNodes"] = new JObject(entries.Select((entry, index) =>
            new JProperty(entry.Id, new JObject { ["position"] = new JObject { ["x"] = 0, ["y"] = index * 130 } }))) };
        var graph = new JObject
        {
            ["AuthoringId"] = id, ["ContentRevision"] = Guid.NewGuid().ToString("N"), ["name"] = name,
            ["m_ContentDomain"] = "graph", ["Domains"] = new JArray(), ["VariableOwnerId"] = id,
            ["EntryDeclarations"] = BtsmtlGraphDocumentJson.WriteEntries(entries.Select(entry =>
                new BtsmtlGraphEntryDeclaration(entry.Hook, entry.Id, OrchestrationExecutionContract.Complete))),
            ["layout"] = new JObject(),
            ["allNodes"] = new JArray(entries.Select(entry => new JObject
            {
                ["UID"] = entry.Id, ["type"] = nameof(BtsmtlEntryFlowNode), ["_name"] = entry.Hook,
                ["_inputPortValues"] = new JObject(), ["outConnections"] = new JArray()
            }))
        };
        var variables = BtsmtlGraphVariableDeclarationsJson.Write(new BtsmtlGraphVariableDeclarations(id, Guid.NewGuid().ToString("N"), []));
        return (id, graph, layout, variables);
    }

    public async Task<AuthoringQueryResult> Fields(string path, SkillAuthoringNodeQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        var (node, ownerId, captured) = await ReadNode(path, input);
        IEnumerable<JObject> fields = StandaloneVariableNodeType.All.TryGetValue((string)node["type"]!, out var variable)
            ? variable.Fields(node, ReadVariables(captured, ownerId)) : [];
        return new(AuthoringQueryPage.Slice(fields, input.Offset, input.Limit));
    }

    public async Task<AuthoringQueryResult> Ports(string path, SkillAuthoringNodeQuery input)
    {
        AuthoringQueryPage.Require(input.Offset, input.Limit);
        var (node, _, captured) = await ReadNode(path, input);
        return new(AuthoringQueryPage.Slice(DescribePorts(NodePorts((string)node["type"]!, node, VariableKinds(captured)),
            (JObject)node["_inputPortValues"]!), input.Offset, input.Limit));
    }

    async Task<(JObject Node, string OwnerId, IReadOnlyList<AuthoringDocumentSnapshot> Documents)> ReadNode(
        string path, SkillAuthoringNodeQuery input)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> captured = await Documents.Capture(input.EditingView);
        AuthoringDocumentSnapshot document = FindDocument(captured, path);
        string pathToGraph = document.Kind == AuthoringDocumentKind.Graph ? document.Kind.RootFile : $"graphs/{input.GraphId}.json";
        BtsmtlGraphDocument graph = BtsmtlGraphDocumentJson.Read(document.Read(pathToGraph));
        if (graph.AuthoringId != input.GraphId)
            throw new ArgumentException($"图 {input.GraphId} 不属于文档 {path}。");
        return (graph.Node(input.NodeId).Json(), graph.VariableOwnerId, captured);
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

    static AuthoringDocumentSnapshot FindDocument(IEnumerable<AuthoringDocumentSnapshot> documents, string path) =>
        documents.FirstOrDefault(document => document.DocumentPath == path)
        ?? throw new FileNotFoundException($"找不到作者文档 {path}。");

    static IEnumerable<string> GraphFiles(AuthoringDocumentKind kind, IEnumerable<string> files) =>
        kind == AuthoringDocumentKind.Graph ? [kind.RootFile] : kind == AuthoringDocumentKind.Timeline
            ? files.Where(file => file.StartsWith("graphs/", StringComparison.Ordinal) && file.EndsWith(".json", StringComparison.Ordinal)) : [];

    static AuthoringGraphProjection ProjectGraph(AuthoringDocumentSnapshot document, string file, JObject? layout,
        BtsmtlGraphVariableKinds variableKinds)
    {
        JObject stored = document.Read(file);
        BtsmtlGraphDocument graph = BtsmtlGraphDocumentJson.Read(stored);
        string route = "graph:" + graph.AuthoringId;
        var projection = new AuthoringGraphProjection(AuthoringGraphProjection.DocumentActor, graph.AuthoringId,
            graph.ContentRevision, graph.AuthoringId, graph.Name, (string?)stored["Role"], [], [], [], [])
        {
            Owner = document.DocumentPath, OwnerName = (string)(document.Root[document.Kind == AuthoringDocumentKind.Timeline ? "m_Name" : "name"])!, File = file,
            AuthoringPath = route, ContentDomain = graph.ContentDomain, Domains = graph.Domains.ToArray(),
            VariableOwnerId = graph.VariableOwnerId,
            EntryAuthoring = graph.IsMacro ? null : new(nameof(BtsmtlEntryFlowNode),
                document.Kind == AuthoringDocumentKind.Graph ? (int)OrchestrationExecutionContract.Complete : null)
        };
        JToken? positions = (file == document.Kind.RootFile ? stored["layout"] : layout?[graph.AuthoringId])?["allNodes"];
        projection.AddFlow((JArray)stored["allNodes"]!, node =>
        {
            string id = (string)node["UID"]!;
            string type = (string)node["type"]!;
            JToken? position = positions?[id]?["position"];
            string name = (string?)node["_name"] ??
                (StandaloneVariableNodeType.All.TryGetValue(type, out var variable) ? variable.DisplayName : type);
            return new(id, name, type, route,
                position is null ? null : new((double)position["x"]!, (double)position["y"]!), node.Path);
        }, node => NodePorts((string)node["type"]!, node, variableKinds).Select(port => new AuthoringGraphPort((string)node["UID"]!,
            port.Id, port.DisplayName, port.IsInput ? "input" : "output", port.IsFlow, PortType(port), route,
            port.ObjectKind?.Id, port.ObjectKind?.DisplayName, AcceptedObjectKinds(port))),
            token => token.Path);
        return projection.Complete();
    }

    static IReadOnlyList<GraphNodePort> NodePorts(string type, JObject source, BtsmtlGraphVariableKinds? variables = null)
    {
        if (BtsmtlNativeValueNodeCatalog.TryGet(type, out BtsmtlNativeValueNodeDefinition definition))
            return definition.Ports;
        return GraphNodePortShapes.Of(FlowDefinition(type, source), variables: variables);
    }

    internal static object FlowDefinition(string type, JObject source)
    {
        if (StandaloneVariableNodeType.All.TryGetValue(type, out var variable))
            return variable.Create(source);
        Type flow = s_FlowNodes.FirstOrDefault(candidate => candidate.Name == type)
            ?? throw new ArgumentException($"独立工作区的节点目录未声明类型 {type}。");
        return Activator.CreateInstance(flow)!;
    }

    static string[]? AcceptedObjectKinds(GraphNodePort port) => port is { IsInput: true, ObjectKind: { } target }
        ? OrchestrationObjectKinds.All.Where(kind => kind.IsAssignableTo(target)).Select(kind => kind.Id).ToArray()
        : null;

    static string PortType(GraphNodePort port) => port.IsFlow ? "Flow" :
        CompileValueTypes.ClrType(CompileValueTypes.FromId(port.ValueTypeId)).Name;

    static IEnumerable<JObject> DescribePorts(IEnumerable<GraphNodePort> ports, JObject inputs) => ports.Select(port => new JObject
    {
        ["direction"] = port.IsInput ? "input" : "output",
        ["port"] = new JObject
        {
            ["ID"] = port.Id, ["name"] = port.DisplayName, ["type"] = PortType(port),
            ["objectKind"] = port.ObjectKind?.Id, ["objectKindName"] = port.ObjectKind?.DisplayName,
            ["acceptedObjectKinds"] = AcceptedObjectKinds(port) is { } kinds ? new JArray(kinds) : null,
            ["serializedValue"] = port.IsInput && !port.IsFlow ? inputs[port.Id] : null
        }
    });

    static JObject DescribeType(string type, JsonElement? edited, string revision, int offset, int limit)
    {
        AuthoringQueryPage.Require(offset, limit);
        JObject configuration = edited is { } value ? AuthoringJsonText.Parse(value.GetRawText()) : new();
        if (StandaloneVariableNodeType.All.TryGetValue(type, out var variable))
            variable.Initialize(configuration);
        IReadOnlyList<GraphNodePort> ports = s_TimelineTypes.Any(value => value.FullName == type || value.Name == type)
            ? [] : NodePorts(type, configuration);
        if (configuration["_inputPortValues"] is not JObject inputs)
            configuration["_inputPortValues"] = inputs = new JObject();
        foreach (GraphNodePort port in ports.Where(port => port.IsInput && !port.IsFlow))
            if (!inputs.ContainsKey(port.Id))
                inputs[port.Id] = port.HasDefault ? JToken.FromObject(port.DefaultValue) :
                    BtsmtlGraphVariableDeclarationsJson.CreateDefault(CompileValueTypes.FromId(port.ValueTypeId));
        JObject describedPorts = AuthoringQueryPage.Slice(DescribePorts(ports, inputs), offset, limit);
        describedPorts["availability"] = new JObject { ["available"] = true, ["reason"] = null };
        return new()
        {
            ["type"] = type, ["sourceRevision"] = revision, ["authoringRevision"] = null,
            ["inputKind"] = null, ["configuration"] = configuration,
            ["fields"] = AuthoringQueryPage.Slice([], offset, limit), ["ports"] = describedPorts
        };
    }
}
