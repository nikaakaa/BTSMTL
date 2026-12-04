using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneMacroAuthoring
{
    static readonly GraphAuthoringMember s_Callee =
        GraphAuthoringMemberBindings.Contract(typeof(BtsmtlMacroCallNode))["graphId"];

    public static string CallType => nameof(BtsmtlMacroCallNode);

    public static IEnumerable<JObject> Fields(BtsmtlGraphDocument graph, JObject node, IReadOnlyList<AuthoringDocumentSnapshot> captured)
    {
        JObject field = AuthoringFieldDescription.Metadata(s_Callee);
        var shared = new AuthoringSharedGraphs(captured);
        shared.DescribeReference(field, graph, node, StandaloneAuthoring.MacroInterfaces, StandaloneAuthoring.PortReader(graph, captured, shared));
        yield return AuthoringFieldDescription.Stored(node, s_Callee, field);
        yield return AuthoringFieldDescription.Stored(node, AuthoringSharedGraphs.InputValuesMember,
            AuthoringSharedGraphs.DescribeInputValues());
    }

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
