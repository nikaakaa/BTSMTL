using System.Text.Json.Serialization;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

sealed record StandaloneMacroInterfaceEdit([property: JsonRequired] AuthoringDocumentEditingView EditingView,
    [property: JsonRequired] string DocumentPath, [property: JsonRequired] AuthoringMacroParameter[] Inputs,
    [property: JsonRequired] AuthoringMacroParameter[] Outputs);

static class StandaloneMacroAuthoring
{
    public const string InputsMember = "inputDefinitions";
    public const string OutputsMember = "outputDefinitions";
    public static readonly string[] ValueTypes = CompileValueTypes.All.Select(CompileValueTypes.Id).ToArray();
    const string InputValues = "_inputPortValues";
    static readonly GraphAuthoringFieldAttribute s_PortDefaults = new(InputValues,
        GraphAuthoringFieldValueKind.Object) { AuthoringVisible = false };
    static readonly GraphAuthoringMember s_Callee =
        GraphAuthoringMemberBindings.Contract(typeof(BtsmtlMacroCallNode))["graphId"];

    public static string CallType => nameof(BtsmtlMacroCallNode);
    public static string CallLabel => "调用共享子图";

    public static IEnumerable<JObject> Fields(BtsmtlGraphDocument graph, JObject node, StandaloneSharedGraphs workspace)
    {
        string? current = (string?)node[BtsmtlGraphDocumentNode.CalleeMember];
        JObject inputs = (JObject)node[InputValues]!;
        string nodeId = (string)node["UID"]!;
        var connectedIds = graph.Nodes.SelectMany(source => source.OutConnections.Select(edge =>
            (Source: source.Id, Edge: edge))).SelectMany(link =>
            link.Source == nodeId ? new[] { (string)link.Edge["sourcePortID"]! } :
            (string?)link.Edge["targetNode"] == nodeId ? [(string)link.Edge["targetPortID"]!] : Array.Empty<string>())
            .ToHashSet(StringComparer.Ordinal);
        var currentPorts = workspace.CallPorts(current)?.ToDictionary(port => port.Id, StringComparer.Ordinal) ?? [];
        var domains = graph.Domains.ToHashSet(StringComparer.Ordinal);
        var callers = workspace.Owner(graph.AuthoringId) is not null ? workspace.TransitiveCallers(graph.AuthoringId) : null;
        var choices = new JArray(workspace.Documents.Where(document => document.Identity != graph.AuthoringId)
            .OrderBy(document => (string?)document.Root["name"], StringComparer.Ordinal).ThenBy(document => document.DocumentPath, StringComparer.Ordinal)
            .Select(document =>
            {
                string? conflict = callers?.Contains(document.Identity) == true
                    ? $"此子图已直接或间接调用「{graph.Name}」，选择它会形成循环引用。"
                    : document.Root["Domains"]!.Values<string>().Any(domain => !domains.Contains(domain))
                        ? "子图声明的领域超出调用方的领域。"
                        : null;
                var associated = new JArray();
                if (conflict is null)
                {
                    var ports = workspace.CallPorts(document.Identity)!.ToDictionary(port => port.Id, StringComparer.Ordinal);
                    if (connectedIds.Any(id => !ports.TryGetValue(id, out var after) ||
                        currentPorts.TryGetValue(id, out var before) && !SamePort(before, after)))
                        conflict = "更换后已有连线的端口会失效，请先断开这些连线。";
                    else
                        associated.Add(new JObject
                        {
                            ["fieldId"] = InputValues, ["serializedMemberPath"] = new JArray(InputValues),
                            ["value"] = Defaults(inputs, currentPorts, ports.Values.Where(port => port.IsInput && !port.IsFlow))
                        });
                }
                return new JObject
                {
                    ["value"] = document.Identity, ["name"] = (string?)document.Root["name"],
                    ["detail"] = document.DocumentPath, ["source"] = document.DocumentPath,
                    ["conflict"] = conflict, ["targets"] = new JArray(), ["associated"] = associated
                };
            }));
        JObject field = StandaloneFieldDescription.Metadata(s_Callee);
        field["displayName"] = "共享子图";
        field["choiceKind"] = s_Callee.Metadata.PickerKind;
        field["choicesAvailability"] = new JObject
        {
            ["available"] = choices.Count > 0,
            ["reason"] = choices.Count == 0 ? "在 Project 中先创建一份可供调用的共享子图。" : null
        };
        field["choices"] = choices;
        yield return StandaloneFieldDescription.Stored(node, s_Callee, field);
        yield return StandaloneFieldDescription.Stored(node, InputValues,
            StandaloneFieldDescription.Metadata(s_PortDefaults, [InputValues], typeof(JObject)));
    }

    public static AuthoringGraphMacroInterface DescribeInterface(BtsmtlGraphDocument graph) =>
        new(Describe(graph.Inputs), Describe(graph.Outputs), ValueTypes);

    static AuthoringMacroParameter[] Describe(IEnumerable<GraphNodePort> ports) => ports.Where(port => !port.IsFlow)
        .Select(port => new AuthoringMacroParameter(port.Id, port.DisplayName, port.ValueTypeId)).ToArray();

    public static GraphNodePort[] Parameters(IEnumerable<AuthoringMacroParameter> changes, GraphAuthoringPortDirection direction,
        IReadOnlyList<GraphNodePort> current)
    {
        var existing = ValuePorts(current);
        var ports = current.Where(port => port.IsFlow).ToList();
        var names = ports.Select(port => port.DisplayName).ToHashSet(StringComparer.Ordinal);
        foreach (AuthoringMacroParameter change in changes)
        {
            string? name = change.Name?.Trim();
            if (string.IsNullOrEmpty(name) || !names.Add(name))
                throw new ArgumentException("子图参数名称必须非空，且在同一方向内唯一。");
            if (!ValueTypes.Contains(change.Type, StringComparer.Ordinal))
                throw new ArgumentException($"独立工作台没有子图值参数类型「{change.Type}」。");
            if (change.Id is not null && !existing.Remove(change.Id))
                throw new ArgumentException($"子图端口「{change.Id}」不属于当前方向或已重复提交。");
            ports.Add(new GraphNodePort(direction, false, change.Id ?? Guid.NewGuid().ToString("D"), name, change.Type, ports.Count));
        }
        return ports.ToArray();
    }

    public static void WriteInterface(JObject root, IEnumerable<GraphNodePort> inputs, IEnumerable<GraphNodePort> outputs)
    {
        root[InputsMember] = new JArray(inputs.Select(Parameter));
        root[OutputsMember] = new JArray(outputs.Select(Parameter));
    }

    static JObject Parameter(GraphNodePort port) =>
        BtsmtlGraphDocumentJson.WriteMacroParameter(port.Id, port.DisplayName, port.ValueTypeId);

    public static void WriteOutputDefaults(JObject root, Dictionary<string, GraphNodePort> before, IEnumerable<GraphNodePort> outputs) =>
        UpdateDefaults(Anchor(root, nameof(BtsmtlMacroOutputNode)), before, outputs);

    public static IEnumerable<(AuthoringDocumentSnapshot Document, Dictionary<string, string> Files)> EditInterface(
        IReadOnlyList<AuthoringDocumentSnapshot> workspace, StandaloneMacroInterfaceEdit edit)
    {
        AuthoringDocumentSnapshot target = workspace.Single(document => document.DocumentPath == edit.DocumentPath);
        if (!StandaloneSharedGraphs.IsShared(target))
            throw new ArgumentException($"「{edit.DocumentPath}」不是可编辑接口的共享子图。");

        JObject root = (JObject)target.Root.DeepClone();
        IReadOnlyList<GraphNodePort> beforeInputs = BtsmtlGraphDocumentJson.ReadMacroParameters(root, GraphAuthoringPortDirection.Input);
        IReadOnlyList<GraphNodePort> beforeOutputs = BtsmtlGraphDocumentJson.ReadMacroParameters(root, GraphAuthoringPortDirection.Output);
        GraphNodePort[] inputs = Parameters(edit.Inputs, GraphAuthoringPortDirection.Input, beforeInputs);
        GraphNodePort[] outputs = Parameters(edit.Outputs, GraphAuthoringPortDirection.Output, beforeOutputs);
        var oldInputs = ValuePorts(beforeInputs);
        var oldOutputs = ValuePorts(beforeOutputs);
        var newInputs = ValuePorts(inputs);
        var newOutputs = ValuePorts(outputs);
        var removedInputs = ChangedPorts(oldInputs, newInputs);
        var removedOutputs = ChangedPorts(oldOutputs, newOutputs);
        bool inputDefaultsChanged = removedInputs.Count > 0 || newInputs.Keys.Except(oldInputs.Keys, StringComparer.Ordinal).Any();
        bool outputDefaultsChanged = removedOutputs.Count > 0 || newOutputs.Keys.Except(oldOutputs.Keys, StringComparer.Ordinal).Any();
        string rootFile = target.Kind.RootFile;

        if (removedInputs.Count > 0 || removedOutputs.Count > 0)
            RequireUnused(root, $"{target.DocumentPath}/{rootFile}",
                ([(string)Anchor(root, nameof(BtsmtlMacroOutputNode))["UID"]!], removedOutputs),
                ([(string)Anchor(root, nameof(BtsmtlMacroInputNode))["UID"]!], removedInputs));
        WriteInterface(root, inputs, outputs);
        if (outputDefaultsChanged)
            WriteOutputDefaults(root, oldOutputs, outputs);
        yield return (target, new Dictionary<string, string>(target.Files, StringComparer.Ordinal)
        {
            [rootFile] = AuthoringJsonText.Text(root)
        });

        if (!inputDefaultsChanged && removedOutputs.Count == 0)
            yield break;
        foreach (AuthoringDocumentSnapshot owner in workspace)
        {
            if (owner == target)
                continue;
            Dictionary<string, string>? files = null;
            foreach (string file in StandaloneAuthoring.GraphFiles(owner.Kind, owner.Files.Keys))
            {
                JObject graph = owner.Read(file);
                var calls = CallNodes(graph).Where(node => (string?)node[BtsmtlGraphDocumentNode.CalleeMember] == target.Identity)
                    .Select(node => (string)node["UID"]!).ToHashSet(StringComparer.Ordinal);
                if (calls.Count == 0)
                    continue;
                RequireUnused(graph, $"{owner.DocumentPath}/{file}", (calls, removedInputs), (calls, removedOutputs));
                if (!inputDefaultsChanged)
                    continue;
                JObject updated = (JObject)graph.DeepClone();
                foreach (JObject call in Nodes(updated).Where(node => calls.Contains((string)node["UID"]!)))
                    UpdateDefaults(call, oldInputs, newInputs.Values);
                files ??= new(owner.Files, StringComparer.Ordinal);
                files[file] = AuthoringJsonText.Text(updated);
            }
            if (files is not null)
                yield return (owner, files);
        }
    }

    public static IEnumerable<JObject> CallNodes(JObject graph) =>
        Nodes(graph).Where(node => (string?)node["type"] == CallType);

    static IEnumerable<JObject> Nodes(JObject graph) => ((JArray)graph["allNodes"]!).Cast<JObject>();
    static JObject Anchor(JObject graph, string type) => Nodes(graph).Single(node => (string?)node["type"] == type);
    static Dictionary<string, GraphNodePort> ValuePorts(IEnumerable<GraphNodePort> ports) =>
        ports.Where(port => !port.IsFlow).ToDictionary(port => port.Id, StringComparer.Ordinal);

    static HashSet<string> ChangedPorts(IReadOnlyDictionary<string, GraphNodePort> before,
        IReadOnlyDictionary<string, GraphNodePort> after) => before.Values
        .Where(port => !after.TryGetValue(port.Id, out var next) || !SamePort(port, next))
        .Select(port => port.Id).ToHashSet(StringComparer.Ordinal);

    static void RequireUnused(JObject graph, string location, (HashSet<string> Nodes, HashSet<string> Ports) inputs,
        (HashSet<string> Nodes, HashSet<string> Ports) outputs)
    {
        if (inputs.Ports.Count == 0 && outputs.Ports.Count == 0)
            return;
        foreach (JObject node in Nodes(graph))
        foreach (JObject edge in ((JArray)node["outConnections"]!).Cast<JObject>())
            if (outputs.Nodes.Contains((string)node["UID"]!) && outputs.Ports.Contains((string)edge["sourcePortID"]!) ||
                inputs.Nodes.Contains((string)edge["targetNode"]!) && inputs.Ports.Contains((string)edge["targetPortID"]!))
                throw new ArgumentException($"「{location}」的连线 {edge["UID"]} 正在使用这个参数。先断开连线，再删除或更改参数类型。");
    }

    static void UpdateDefaults(JObject node, IReadOnlyDictionary<string, GraphNodePort> before, IEnumerable<GraphNodePort> after) =>
        node[InputValues] = Defaults((JObject)node[InputValues]!, before, after);

    static JObject Defaults(JObject values, IReadOnlyDictionary<string, GraphNodePort> before, IEnumerable<GraphNodePort> after) =>
        new(after.Select(port => new JProperty(port.Id,
            values[port.Id] is { } value && before.TryGetValue(port.Id, out var previous) && SamePort(previous, port)
                ? value.DeepClone() : StandaloneAuthoring.PortDefault(port))));

    static bool SamePort(GraphNodePort before, GraphNodePort after) =>
        before.IsInput == after.IsInput && before.ValueTypeId == after.ValueTypeId;

    public static object Relation(AuthoringGraphProjection caller, AuthoringGraphNode node,
        AuthoringDocumentSnapshot callee) => new
    {
        source = new
        {
            owner = caller.Owner, ownerName = caller.OwnerName, file = caller.File, graphId = caller.Id, nodeId = node.Id,
            fieldId = s_Callee.Metadata.FieldId, serializedMemberPath = s_Callee.SerializedMemberPath, roles = new JObject()
        },
        target = new
        {
            kind = "graph", id = callee.Identity, displayName = (string?)callee.Root["name"],
            role = "Subgraph", owner = callee.DocumentPath, ownerName = (string?)callee.Root["name"],
            file = callee.Kind.RootFile, ownership = "Shared"
        }
    };
}
