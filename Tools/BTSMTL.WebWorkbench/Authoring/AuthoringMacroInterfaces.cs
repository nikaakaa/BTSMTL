using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public delegate Func<BtsmtlGraphDocumentNode, IReadOnlyList<GraphNodePort>> AuthoringPortReader(
    AuthoringDocumentSnapshot owner, BtsmtlGraphDocument graph, AuthoringSharedGraphs shared);

public sealed class AuthoringMacroInterfaces(string[] valueTypes, Func<AuthoringDocumentSnapshot, IEnumerable<string>> graphFiles,
    Func<GraphNodePort, JToken> portDefault, Func<string, CompileValueType>? storageType = null)
{
    const string InputsMember = "inputDefinitions";
    const string OutputsMember = "outputDefinitions";
    readonly Func<string, CompileValueType> m_StorageType = storageType ?? CompileValueTypes.FromId;

    public static bool IsShared(AuthoringDocumentSnapshot document) =>
        document.Kind == AuthoringDocumentKind.Graph && IsSharedGraph(document.Root);

    public static bool IsSharedGraph(JObject graph) =>
        (string?)graph["m_ContentDomain"] == "macro" && (string?)graph["Ownership"] == "Shared";

    public static bool IsCallNodeType(string type) => BtsmtlGraphDocumentViews.MacroNodeRole(type) == CompileNodeRole.MacroCall;

    public static IEnumerable<JObject> CallNodes(JObject graph) => Nodes(graph).Where(node => IsCallNodeType((string)node["type"]!));

    public AuthoringGraphMacroInterface Describe(BtsmtlGraphDocument graph) =>
        new(Describe(graph.Inputs), Describe(graph.Outputs), valueTypes);

    public void DescribeCreation(JObject type)
    {
        var configuration = (JObject)type["configuration"]!;
        configuration[InputsMember] = new JArray();
        configuration[OutputsMember] = new JArray();
        type["graphParameters"] = new JObject
        {
            ["inputsMember"] = InputsMember, ["outputsMember"] = OutputsMember,
            ["valueTypes"] = new JArray(valueTypes)
        };
    }

    public void ConfigureDraft(JObject root, JObject configuration, IReadOnlyList<GraphNodePort> inputTemplate,
        IReadOnlyList<GraphNodePort> outputTemplate)
    {
        var inputs = Parameters(configuration[InputsMember]?.ToObject<AuthoringMacroParameter[]>() ?? [],
            GraphAuthoringPortDirection.Input, inputTemplate);
        var outputs = Parameters(configuration[OutputsMember]?.ToObject<AuthoringMacroParameter[]>() ?? [],
            GraphAuthoringPortDirection.Output, outputTemplate);
        WriteInterface(root, inputs, outputs);
        UpdateDefaults(Anchor(root, nameof(BtsmtlMacroOutputNode)), ValuePorts(outputTemplate), outputs);
    }

    public Task<JObject> Save(AuthoringDocumentService documents, AuthoringMacroInterfaceEdit edit)
    {
        AuthoringDocumentEditingView request = edit.EditingView;
        if (!request.Writes.Any(write => write.DocumentPath == edit.DocumentPath && !write.Deleted) &&
            !request.Reads.Any(read => read.DocumentPath == edit.DocumentPath))
            throw new ArgumentException("保存子图接口需要提交当前子图的作者修订。");
        return documents.Save(request, (captured, view, writes) =>
        {
            var planned = writes.ToDictionary(write => write.DirectoryPath, StringComparer.OrdinalIgnoreCase);
            foreach (var (owner, files) in EditInterface(view, edit))
            {
                string expected = planned.TryGetValue(owner.DirectoryPath, out var existing) ? existing.ExpectedRevision : owner.Revision;
                planned[owner.DirectoryPath] = new AuthoringDocumentWrite(owner.Kind, owner.DirectoryPath, expected, files);
            }
            var prepared = planned.Values.ToArray();
            var edits = prepared.Select(write => new AuthoringDocumentEdit(write.Kind.Id,
                Path.GetRelativePath(documents.Workspace, write.DirectoryPath).Replace('\\', '/'),
                write.ExpectedRevision, write.Files, write.IsDeletion)).ToArray();
            return documents.Adapter.PrepareSave(documents.Workspace, prepared, captured, request with { Writes = edits });
        });
    }

    public void ValidateReferences(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes, AuthoringPortReader readPorts,
        Action<JObject, string>? validateGraph = null)
    {
        var directories = writes.Where(write => !write.IsDeletion).Select(write => write.DirectoryPath)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (directories.Count == 0)
            return;
        var saved = before.Where(document => directories.Contains(document.DirectoryPath))
            .ToDictionary(document => document.DirectoryPath, StringComparer.OrdinalIgnoreCase);
        AuthoringSharedGraphs? shared = null;
        foreach (AuthoringDocumentSnapshot owner in after.Where(document => directories.Contains(document.DirectoryPath)))
        {
            AuthoringDocumentSnapshot? prior = saved.GetValueOrDefault(owner.DirectoryPath);
            foreach (string file in graphFiles(owner))
            {
                string? oldText = prior?.Files.GetValueOrDefault(file);
                if (oldText == owner.Files[file])
                    continue;
                JObject graph = owner.Read(file);
                validateGraph?.Invoke(graph, $"作者文件「{owner.DocumentPath}/{file}」");
                var calls = CallNodes(graph)
                    .Select(node => (Node: node, Id: (string)node["UID"]!, Target: (string?)node[BtsmtlGraphDocumentNode.CalleeMember]))
                    .Where(call => call.Target is { Length: > 0 }).ToArray();
                if (calls.Length == 0)
                    continue;
                string graphId = (string)graph["AuthoringId"]!;
                JObject? oldGraph = oldText is null ? null : prior!.Read(file);
                if ((string?)oldGraph?["AuthoringId"] != graphId)
                    oldGraph = null;
                Dictionary<string, string?> previousTargets = oldGraph is null ? [] : CallNodes(oldGraph).ToDictionary(node => (string)node["UID"]!,
                    node => (string?)node[BtsmtlGraphDocumentNode.CalleeMember], StringComparer.Ordinal);
                var reboundCalls = calls.ToDictionary(call => call.Id,
                    call => previousTargets.GetValueOrDefault(call.Id) != call.Target, StringComparer.Ordinal);
                var connections = AuthoringSharedGraphs.Connections(Outgoing(graph), reboundCalls.ContainsKey)
                    .ToLookup(connection => connection.NodeId, StringComparer.Ordinal);
                HashSet<AuthoringSharedGraphs.CallConnection> previousConnections = oldGraph is null || connections.Count == 0 ? []
                    : AuthoringSharedGraphs.Connections(Outgoing(oldGraph), reboundCalls.ContainsKey).ToHashSet();

                bool CheckFromThisCall(AuthoringSharedGraphs.CallConnection connection)
                {
                    bool changed = !previousConnections.Contains(connection);
                    if (connection.IsInput && reboundCalls.TryGetValue(connection.PeerNodeId, out bool sourceRebound) &&
                        (changed || sourceRebound))
                        return false;
                    return changed || reboundCalls[connection.NodeId];
                }

                IReadOnlySet<string>? domains = null;
                IReadOnlySet<string>? callers = null;
                Func<AuthoringSharedGraphs.CallConnection, GraphNodePort?>? peers = null;
                foreach (var (call, node, id) in calls)
                {
                    bool rebound = reboundCalls[node];
                    var wires = connections[node].Where(CheckFromThisCall).ToArray();
                    if (!rebound && wires.Length == 0)
                        continue;
                    shared ??= new AuthoringSharedGraphs(after);
                    string location = $"「{owner.DocumentPath}/{file}」的节点「{node}」";
                    AuthoringDocumentSnapshot target = shared.Owner(id)
                        ?? throw new ArgumentException($"{location} 引用的共享子图「{id}」已不存在或不再共享。请重新选择目标。");
                    if (rebound)
                    {
                        domains ??= graph["Domains"]!.Values<string>().Select(domain => domain!).ToHashSet(StringComparer.Ordinal);
                        if (shared.Owner(graphId) is not null)
                            callers ??= shared.TransitiveCallers(graphId);
                        if (AuthoringSharedGraphs.ReferenceConflict(graphId, (string?)graph["name"], domains, callers, target) is { } conflict)
                            throw new ArgumentException($"{location}：{conflict}");
                    }

                    var ports = shared.CallPorts(id)!.ToDictionary(port => port.Id, StringComparer.Ordinal);
                    if (wires.Length > 0)
                    {
                        if (peers is null)
                        {
                            BtsmtlGraphDocument document = BtsmtlGraphDocumentJson.Read(graph);
                            peers = AuthoringSharedGraphs.PeerPorts(document, readPorts(owner, document, shared));
                        }
                        if (AuthoringSharedGraphs.ConnectionConflict(wires, ports, peers, CanConnect) is { } wireConflict)
                            throw new ArgumentException($"{location}：{wireConflict}");
                    }
                    if (rebound)
                        RequireDefaults(location, (JObject)call[AuthoringSharedGraphs.InputValuesMember]!, ports.Values);
                }
            }
        }
    }

    public bool CanConnect(GraphNodePort port, GraphNodePort peer)
    {
        if (port.IsInput == peer.IsInput || port.IsFlow != peer.IsFlow)
            return false;
        if (port.IsFlow)
            return true;
        GraphNodePort output = port.IsInput ? peer : port;
        GraphNodePort input = port.IsInput ? port : peer;
        if (!CompileValueTypes.TryFromId(output.ValueTypeId, out CompileValueType outputType) ||
            !CompileValueTypes.TryFromId(input.ValueTypeId, out CompileValueType inputType))
            return output.ValueTypeId == input.ValueTypeId && valueTypes.Contains(input.ValueTypeId, StringComparer.Ordinal);
        return outputType.WithObjectKind(output.ObjectKind).IsAssignableTo(inputType.WithObjectKind(input.ObjectKind));
    }

    void RequireDefaults(string location, JObject values, IEnumerable<GraphNodePort> ports)
    {
        int inputCount = 0;
        foreach (GraphNodePort port in ports.Where(port => port.IsInput && !port.IsFlow))
        {
            inputCount++;
            if (!values.TryGetValue(port.Id, out JToken? value))
                throw new ArgumentException($"{location}缺少「{port.DisplayName}」的默认值。请重新选择共享子图。");
            try
            {
                BtsmtlGraphVariableDeclarationsJson.RequireDefault(m_StorageType(port.ValueTypeId), value);
            }
            catch (Exception exception) when (exception is InvalidDataException or ArgumentException or FormatException or OverflowException)
            {
                throw new ArgumentException($"{location}的「{port.DisplayName}」默认值与端口类型「{port.ValueTypeId}」不符。请重新选择共享子图。", exception);
            }
        }
        if (values.Count != inputCount)
            throw new ArgumentException($"{location}仍包含已移除输入的默认值。请重新选择共享子图。");
    }

    IEnumerable<(AuthoringDocumentSnapshot Owner, Dictionary<string, string> Files)> EditInterface(
        IReadOnlyList<AuthoringDocumentSnapshot> workspace, AuthoringMacroInterfaceEdit edit)
    {
        var target = workspace.FirstOrDefault(document => document.DocumentPath == edit.DocumentPath);
        if (target is null || !IsShared(target))
            throw new ArgumentException($"「{edit.DocumentPath}」不是可编辑接口的共享子图。");

        JObject root = (JObject)target.Root.DeepClone();
        var beforeInputs = BtsmtlGraphDocumentJson.ReadMacroParameters(root, GraphAuthoringPortDirection.Input);
        var beforeOutputs = BtsmtlGraphDocumentJson.ReadMacroParameters(root, GraphAuthoringPortDirection.Output);
        var inputs = Parameters(edit.Inputs, GraphAuthoringPortDirection.Input, beforeInputs);
        var outputs = Parameters(edit.Outputs, GraphAuthoringPortDirection.Output, beforeOutputs);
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
            UpdateDefaults(Anchor(root, nameof(BtsmtlMacroOutputNode)), oldOutputs, newOutputs.Values);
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
            foreach (string file in graphFiles(owner))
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
                files ??= new Dictionary<string, string>(owner.Files, StringComparer.Ordinal);
                files[file] = AuthoringJsonText.Text(updated);
            }
            if (files is not null)
                yield return (owner, files);
        }
    }

    static AuthoringMacroParameter[] Describe(IEnumerable<GraphNodePort> ports) => ports.Where(port => !port.IsFlow)
        .Select(port => new AuthoringMacroParameter(port.Id, port.DisplayName, port.ValueTypeId)).ToArray();

    GraphNodePort[] Parameters(IEnumerable<AuthoringMacroParameter> changes, GraphAuthoringPortDirection direction,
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
            if (!valueTypes.Contains(change.Type, StringComparer.Ordinal))
                throw new ArgumentException($"当前工作台没有子图值参数类型「{change.Type}」。");
            if (change.Id is not null && !existing.Remove(change.Id))
                throw new ArgumentException($"子图端口「{change.Id}」不属于当前方向或已重复提交。");
            ports.Add(new GraphNodePort(direction, false, change.Id ?? Guid.NewGuid().ToString("D"), name, change.Type, ports.Count));
        }
        return ports.ToArray();
    }

    static void WriteInterface(JObject root, IEnumerable<GraphNodePort> inputs, IEnumerable<GraphNodePort> outputs)
    {
        root[InputsMember] = new JArray(inputs.Select(Parameter));
        root[OutputsMember] = new JArray(outputs.Select(Parameter));
    }

    static JObject Parameter(GraphNodePort port) =>
        BtsmtlGraphDocumentJson.WriteMacroParameter(port.Id, port.DisplayName, port.ValueTypeId);

    static IEnumerable<JObject> Nodes(JObject graph) => ((JArray)graph["allNodes"]!).Cast<JObject>();
    static IEnumerable<(string, IEnumerable<JObject>)> Outgoing(JObject graph) => Nodes(graph)
        .Select(node => ((string)node["UID"]!, ((JArray)node["outConnections"]!).Cast<JObject>()));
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

    void UpdateDefaults(JObject node, IReadOnlyDictionary<string, GraphNodePort> before, IEnumerable<GraphNodePort> after) =>
        node[AuthoringSharedGraphs.InputValuesMember] = Defaults((JObject)node[AuthoringSharedGraphs.InputValuesMember]!, before, after);

    public JObject Defaults(JObject values, IReadOnlyDictionary<string, GraphNodePort> before, IEnumerable<GraphNodePort> after) =>
        new(after.Where(port => !port.IsFlow).Select(port => new JProperty(port.Id,
            values[port.Id] is { } value && before.TryGetValue(port.Id, out var previous) && SamePort(previous, port)
                ? value.DeepClone() : portDefault(port))));

    public static bool SamePort(GraphNodePort before, GraphNodePort after) =>
        before.IsInput == after.IsInput && before.ValueTypeId == after.ValueTypeId;
}
