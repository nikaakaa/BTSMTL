using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public sealed class AuthoringSharedGraphs(IEnumerable<AuthoringDocumentSnapshot> workspace)
{
    public const string InputValuesMember = "_inputPortValues";
    public const string CallLabel = "调用共享子图";

    internal readonly record struct CallConnection(string Id, string NodeId, string PortId, string PeerNodeId,
        string PeerPortId, bool IsInput);

    static readonly GraphAuthoringFieldAttribute s_PortDefaults = new(InputValuesMember,
        GraphAuthoringFieldValueKind.Object) { AuthoringVisible = false };

    readonly Dictionary<string, AuthoringDocumentSnapshot> m_Owners = workspace
        .Where(AuthoringMacroInterfaces.IsShared)
        .ToDictionary(document => document.Identity, StringComparer.Ordinal);
    readonly Dictionary<string, BtsmtlGraphDocument> m_Graphs = new(StringComparer.Ordinal);
    readonly Dictionary<string, GraphNodePort[]> m_Ports = new(StringComparer.Ordinal);
    ILookup<string, string>? m_CallersByTarget;

    public IEnumerable<AuthoringDocumentSnapshot> Documents => m_Owners.Values;

    public AuthoringDocumentSnapshot? Owner(string? id) => id is null ? null : m_Owners.GetValueOrDefault(id);

    public IReadOnlyList<GraphNodePort>? CallPorts(string? id)
    {
        if (Owner(id) is not { } owner)
            return null;
        if (!m_Ports.TryGetValue(owner.Identity, out var ports))
        {
            ports = BtsmtlGraphDocumentJson.ReadMacroParameters(owner.Root, GraphAuthoringPortDirection.Input)
                .Concat(BtsmtlGraphDocumentJson.ReadMacroParameters(owner.Root, GraphAuthoringPortDirection.Output)).ToArray();
            m_Ports.Add(owner.Identity, ports);
        }
        return ports;
    }

    public BtsmtlGraphDocument Read(AuthoringDocumentSnapshot owner)
    {
        if (!m_Graphs.TryGetValue(owner.Identity, out var graph))
            m_Graphs.Add(owner.Identity, graph = BtsmtlGraphDocumentJson.Read(owner.Root));
        return graph;
    }

    public static JObject DescribeInputValues() =>
        AuthoringFieldDescription.Metadata(s_PortDefaults, [InputValuesMember], typeof(JObject));

    public void DescribeReference(JObject field, BtsmtlGraphDocument graph, JObject node, AuthoringMacroInterfaces interfaces,
        Func<BtsmtlGraphDocumentNode, IReadOnlyList<GraphNodePort>> readPorts)
    {
        string? current = (string?)node[BtsmtlGraphDocumentNode.CalleeMember];
        JObject inputs = (JObject)node[InputValuesMember]!;
        string nodeId = (string)node["UID"]!;
        var connections = Connections(graph.Nodes.Select(source => (source.Id, (IEnumerable<JObject>)source.OutConnections)),
            id => id == nodeId).ToArray();
        var peers = PeerPorts(graph, readPorts);
        var currentPorts = CallPorts(current)?.ToDictionary(port => port.Id, StringComparer.Ordinal) ?? [];
        var domains = graph.Domains.ToHashSet(StringComparer.Ordinal);
        var callers = Owner(graph.AuthoringId) is not null ? TransitiveCallers(graph.AuthoringId) : null;
        var choices = new JArray(Documents.Where(document => document.Identity != graph.AuthoringId)
            .OrderBy(document => (string?)document.Root["name"], StringComparer.Ordinal).ThenBy(document => document.DocumentPath, StringComparer.Ordinal)
            .Select(document =>
            {
                string? conflict = ReferenceConflict(graph.AuthoringId, graph.Name, domains, callers, document);
                var associated = new JArray();
                if (conflict is null)
                {
                    var ports = CallPorts(document.Identity)!.ToDictionary(port => port.Id, StringComparer.Ordinal);
                    conflict = ConnectionConflict(connections, ports, peers);
                    if (conflict is null)
                        associated.Add(new JObject
                        {
                            ["fieldId"] = InputValuesMember, ["serializedMemberPath"] = new JArray(InputValuesMember),
                            ["value"] = interfaces.Defaults(inputs, currentPorts, ports.Values.Where(port => port.IsInput))
                        });
                }
                return new JObject
                {
                    ["value"] = document.Identity, ["name"] = (string?)document.Root["name"],
                    ["detail"] = document.DocumentPath, ["source"] = document.DocumentPath,
                    ["conflict"] = conflict, ["targets"] = new JArray(), ["associated"] = associated
                };
            }));
        field["displayName"] = "共享子图";
        field["choiceKind"] = field["pickerKind"]!.DeepClone();
        field["choicesTarget"] = "value";
        field["choicesAvailability"] = new JObject
        {
            ["available"] = choices.Count > 0,
            ["reason"] = choices.Count == 0 ? "在 Project 中先创建一份可供调用的共享子图。" : null
        };
        field["choices"] = choices;
    }

    internal static IEnumerable<CallConnection> Connections(IEnumerable<(string NodeId, IEnumerable<JObject> Edges)> nodes,
        Func<string, bool> isCall)
    {
        foreach (var (node, edges) in nodes)
        {
            bool sourceIsCall = isCall(node);
            foreach (JObject edge in edges)
            {
                string target = (string)edge["targetNode"]!;
                bool targetIsCall = isCall(target);
                if (!sourceIsCall && !targetIsCall)
                    continue;
                string id = (string)edge["UID"]!;
                string sourcePort = (string)edge["sourcePortID"]!;
                string targetPort = (string)edge["targetPortID"]!;
                if (sourceIsCall)
                    yield return new CallConnection(id, node, sourcePort, target, targetPort, false);
                if (targetIsCall)
                    yield return new CallConnection(id, target, targetPort, node, sourcePort, true);
            }
        }
    }

    internal static string? ConnectionConflict(IEnumerable<CallConnection> connections,
        IReadOnlyDictionary<string, GraphNodePort> ports, Func<CallConnection, GraphNodePort?> peerPort)
    {
        foreach (CallConnection connection in connections)
        {
            if (ports.TryGetValue(connection.PortId, out var port) && port.IsInput == connection.IsInput)
            {
                GraphNodePort? peer = connection.PeerNodeId == connection.NodeId
                    ? ports.GetValueOrDefault(connection.PeerPortId) : peerPort(connection);
                if (peer is not null && CanConnect(port, peer))
                    continue;
            }
            return $"连线「{connection.Id}」的端口「{connection.PortId}」与节点「{connection.PeerNodeId}」的端口「{connection.PeerPortId}」不兼容。请按当前接口重新接线。";
        }
        return null;
    }

    internal static Func<CallConnection, GraphNodePort?> PeerPorts(BtsmtlGraphDocument graph,
        Func<BtsmtlGraphDocumentNode, IReadOnlyList<GraphNodePort>> readPorts)
    {
        Dictionary<string, BtsmtlGraphDocumentNode>? nodes = null;
        var portsByNode = new Dictionary<string, Dictionary<(bool Input, string Id), GraphNodePort>>(StringComparer.Ordinal);
        return connection =>
        {
            if (!portsByNode.TryGetValue(connection.PeerNodeId, out var ports))
            {
                nodes ??= graph.Nodes.ToDictionary(node => node.Id, StringComparer.Ordinal);
                ports = readPorts(nodes[connection.PeerNodeId]).ToDictionary(port => (port.IsInput, port.Id));
                portsByNode.Add(connection.PeerNodeId, ports);
            }
            return ports.GetValueOrDefault((!connection.IsInput, connection.PeerPortId));
        };
    }

    static bool CanConnect(GraphNodePort port, GraphNodePort peer)
    {
        if (port.IsInput == peer.IsInput || port.IsFlow != peer.IsFlow)
            return false;
        if (port.IsFlow)
            return true;
        GraphNodePort output = port.IsInput ? peer : port;
        GraphNodePort input = port.IsInput ? port : peer;
        return CompileValueTypes.FromId(output.ValueTypeId).WithObjectKind(output.ObjectKind)
            .IsAssignableTo(CompileValueTypes.FromId(input.ValueTypeId).WithObjectKind(input.ObjectKind));
    }

    internal static string? ReferenceConflict(string graphId, string? graphName, IReadOnlySet<string> domains,
        IReadOnlySet<string>? callers, AuthoringDocumentSnapshot target)
    {
        if (target.Identity == graphId || callers?.Contains(target.Identity) == true)
            return $"此子图已直接或间接调用「{graphName}」，选择它会形成循环引用。";
        return target.Root["Domains"]!.Values<string>().Any(domain => !domains.Contains(domain!))
            ? "子图声明的领域超出调用方的领域。" : null;
    }

    public HashSet<string> TransitiveCallers(string target)
    {
        var callersByTarget = m_CallersByTarget ??= Documents
            .SelectMany(owner => AuthoringMacroInterfaces.CallNodes(owner.Root)
                .Select(node => (Caller: owner.Identity, Target: (string?)node[BtsmtlGraphDocumentNode.CalleeMember])))
            .Where(link => link.Target is not null)
            .ToLookup(link => link.Target!, link => link.Caller, StringComparer.Ordinal);
        var callers = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Stack<string>();
        pending.Push(target);
        while (pending.TryPop(out var callee))
            foreach (string caller in callersByTarget[callee])
                if (caller != target && callers.Add(caller))
                    pending.Push(caller);
        return callers;
    }

    public IEnumerable<AuthoringDocumentSnapshot> Closure(IEnumerable<BtsmtlGraphDocument> roots)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Stack<BtsmtlGraphDocument>(roots);
        while (pending.TryPop(out var graph))
            foreach (BtsmtlGraphDocumentNode node in graph.Nodes)
            {
                if (!AuthoringMacroInterfaces.IsCallNodeType(node.TypeName) || string.IsNullOrEmpty(node.CalleeId) || !seen.Add(node.CalleeId))
                    continue;
                AuthoringDocumentSnapshot callee = Owner(node.CalleeId) ?? throw new InvalidDataException(
                    $"图「{graph.Name}」的节点「{node.Id}」引用的共享子图「{node.CalleeId}」不存在。");
                yield return callee;
                pending.Push(Read(callee));
            }
    }
}
