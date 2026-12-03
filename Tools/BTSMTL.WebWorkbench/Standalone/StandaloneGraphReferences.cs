using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneGraphReferences
{
    public static IEnumerable<JObject> Referrers(IReadOnlyList<AuthoringDocumentSnapshot> workspace, string identity)
    {
        foreach (var (owner, file, graph) in Graphs(workspace))
            foreach (JObject call in StandaloneSharedGraphs.CallNodes(graph))
            {
                JToken? reference = call[BtsmtlGraphDocumentNode.CalleeMember];
                if ((string?)reference != identity)
                    continue;
                yield return new JObject
                {
                    ["identity"] = identity, ["owner"] = owner.DocumentPath, ["ownerName"] = StandaloneAuthoring.DocumentName(owner),
                    ["file"] = file, ["path"] = reference!.Path, ["graphId"] = graph["AuthoringId"], ["nodeId"] = call["UID"]
                };
            }
    }

    public static void ValidateSave(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        HashSet<string> removedShared = ValidateGraphWrites(before, after, writes);
        var variables = new AuthoringVariableRemovals(before, after, writes);
        if (variables.IsEmpty && removedShared.Count == 0)
            return;

        foreach (var (owner, file, graph) in Graphs(after))
        {
            string? variableOwner = (string?)graph["VariableOwnerId"];
            bool checkVariables = variables.CheckGraphOwner(variableOwner, owner.DocumentPath, file);
            if (!checkVariables && removedShared.Count == 0)
                continue;

            foreach (JObject node in (JArray)graph["allNodes"]!)
            {
                string type = (string)node["type"]!;
                if (removedShared.Count != 0 && StandaloneSharedGraphs.IsCallNodeType(type) &&
                    (string?)node[BtsmtlGraphDocumentNode.CalleeMember] is { } target && removedShared.Contains(target))
                    throw new ArgumentException($"共享子图「{target}」仍由「{owner.DocumentPath}/{file}」的节点「{node["UID"]}」调用。");

                if (checkVariables && StandaloneVariableNodeType.All.TryGetValue(type, out var variable))
                {
                    var binding = variable.Binding(node);
                    if (binding.OwnerId == variableOwner)
                        variables.CheckNode(binding, owner.DocumentPath, file, (string)node["UID"]!);
                }
            }
        }
    }

    static HashSet<string> ValidateGraphWrites(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var directories = writes.Where(write => write.Kind == AuthoringDocumentKind.Graph || write.Kind == AuthoringDocumentKind.Timeline)
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (directories.Count == 0)
            return [];

        var saved = before.Where(document => directories.Contains(document.DirectoryPath))
            .ToDictionary(document => document.DirectoryPath, StringComparer.OrdinalIgnoreCase);
        var removed = saved.Values.Where(StandaloneSharedGraphs.IsShared).Select(document => document.Identity)
            .ToHashSet(StringComparer.Ordinal);
        StandaloneSharedGraphs? shared = null;
        foreach (AuthoringDocumentSnapshot owner in after.Where(document => directories.Contains(document.DirectoryPath)))
        {
            bool isShared = StandaloneSharedGraphs.IsShared(owner);
            if (isShared)
                removed.Remove(owner.Identity);
            if (owner.Kind == AuthoringDocumentKind.Timeline)
                foreach (var reference in StandaloneTimeline.References(StandaloneTimeline.Read(owner)))
                    StandaloneTimeline.Resolve(owner, reference);

            AuthoringDocumentSnapshot? prior = saved.GetValueOrDefault(owner.DirectoryPath);
            foreach (string file in StandaloneAuthoring.GraphFiles(owner.Kind, owner.Files.Keys))
            {
                string? oldText = prior?.Files.GetValueOrDefault(file);
                if (oldText == owner.Files[file])
                    continue;

                JObject graph = owner.Read(file);
                string graphId = (string)graph["AuthoringId"]!;
                JObject? oldGraph = oldText is null ? null : prior!.Read(file);
                HashSet<string>? callers = null;
                foreach (var (node, target) in ChangedCalls(graph, oldGraph))
                {
                    var workspace = shared ??= new StandaloneSharedGraphs(after);
                    string source = $"「{owner.DocumentPath}/{file}」的节点「{node}」";
                    if (workspace.Owner(target) is null)
                        throw new ArgumentException($"{source} 引用的共享子图「{target}」已不存在或不再共享。请重新选择目标。");
                    if (target == graphId || isShared &&
                        (callers ??= workspace.TransitiveCallers(owner.Identity)).Contains(target))
                        throw new ArgumentException($"{source} 调用「{target}」会形成循环引用。请重新选择目标。");
                }
            }
        }
        if (removed.Count != 0)
        {
            var workspace = shared ??= new StandaloneSharedGraphs(after);
            removed.RemoveWhere(identity => workspace.Owner(identity) is not null);
        }
        return removed;
    }

    static IEnumerable<(string Node, string Target)> ChangedCalls(JObject graph, JObject? previous)
    {
        var saved = previous is not null && (string?)previous["AuthoringId"] == (string?)graph["AuthoringId"]
            ? StandaloneSharedGraphs.CallNodes(previous).ToDictionary(call => (string)call["UID"]!,
                call => (string?)call[BtsmtlGraphDocumentNode.CalleeMember], StringComparer.Ordinal)
            : null;
        foreach (JObject call in StandaloneSharedGraphs.CallNodes(graph))
        {
            string node = (string)call["UID"]!;
            string? target = (string?)call[BtsmtlGraphDocumentNode.CalleeMember];
            if (!string.IsNullOrEmpty(target) && saved?.GetValueOrDefault(node) != target)
                yield return (node, target);
        }
    }

    static IEnumerable<(AuthoringDocumentSnapshot Owner, string File, JObject Value)> Graphs(
        IReadOnlyList<AuthoringDocumentSnapshot> workspace)
    {
        foreach (AuthoringDocumentSnapshot owner in workspace)
            foreach (string file in StandaloneAuthoring.GraphFiles(owner.Kind, owner.Files.Keys))
                yield return (owner, file, owner.Read(file));
    }
}
