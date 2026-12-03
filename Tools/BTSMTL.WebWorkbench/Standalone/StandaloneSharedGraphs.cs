using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneSharedGraphs(IReadOnlyList<AuthoringDocumentSnapshot> workspace)
{
    readonly Dictionary<string, AuthoringDocumentSnapshot> m_Owners = workspace
        .Where(IsShared)
        .ToDictionary(document => document.Identity, StringComparer.Ordinal);
    readonly Dictionary<string, BtsmtlGraphDocument> m_Graphs = new(StringComparer.Ordinal);
    readonly Dictionary<string, GraphNodePort[]> m_Ports = new(StringComparer.Ordinal);
    ILookup<string, string>? m_CallersByTarget;

    public static bool IsShared(AuthoringDocumentSnapshot document) =>
        document.Kind == AuthoringDocumentKind.Graph && document.ContentDomain == "macro" &&
        (string?)document.Root["Ownership"] == "Shared";

    public static bool IsCallNodeType(string type) =>
        BtsmtlGraphDocumentViews.MacroNodeRole(type) == CompileNodeRole.MacroCall;

    public static IEnumerable<JObject> CallNodes(JObject graph) =>
        ((JArray)graph["allNodes"]!).Cast<JObject>().Where(node => IsCallNodeType((string)node["type"]!));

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

    public HashSet<string> TransitiveCallers(string target)
    {
        var callersByTarget = m_CallersByTarget ??= Documents
            .SelectMany(owner => CallNodes(owner.Root)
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
                if (IsCallNodeType(node.TypeName) &&
                    Owner(node.CalleeId) is { } callee && seen.Add(callee.Identity))
                {
                    yield return callee;
                    pending.Push(Read(callee));
                }
    }
}
