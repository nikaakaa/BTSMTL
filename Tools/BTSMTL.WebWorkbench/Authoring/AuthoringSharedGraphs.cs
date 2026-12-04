using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public sealed class AuthoringSharedGraphs(IEnumerable<AuthoringDocumentSnapshot> workspace)
{
    public const string InputValuesMember = "_inputPortValues";
    public const string CallLabel = "调用共享子图";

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

    public void DescribeReference(JObject field, BtsmtlGraphDocument graph, JObject node, AuthoringMacroInterfaces interfaces)
    {
        string? current = (string?)node[BtsmtlGraphDocumentNode.CalleeMember];
        JObject inputs = (JObject)node[InputValuesMember]!;
        string nodeId = (string)node["UID"]!;
        var connectedIds = graph.Nodes.SelectMany(source => source.OutConnections.Select(edge =>
            (Source: source.Id, Edge: edge))).SelectMany(link =>
            link.Source == nodeId ? new[] { (string)link.Edge["sourcePortID"]! } :
            (string?)link.Edge["targetNode"] == nodeId ? [(string)link.Edge["targetPortID"]!] : Array.Empty<string>())
            .ToHashSet(StringComparer.Ordinal);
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
                    if (connectedIds.Any(id => !ports.TryGetValue(id, out var after) ||
                        currentPorts.TryGetValue(id, out var before) && !AuthoringMacroInterfaces.SamePort(before, after)))
                        conflict = "更换后已有连线的端口会失效，请先断开这些连线。";
                    else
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
                if (AuthoringMacroInterfaces.IsCallNodeType(node.TypeName) &&
                    Owner(node.CalleeId) is { } callee && seen.Add(callee.Identity))
                {
                    yield return callee;
                    pending.Push(Read(callee));
                }
    }
}
