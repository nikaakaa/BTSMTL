using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using BTSMTL.Orchestration;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneGraphCompiler
{
    readonly BtsmtlGraphDocumentViews m_Views;
    readonly Func<string, BtsmtlGraphVariableDeclarations> m_VariableOwner;

    public StandaloneGraphCompiler(IReadOnlyDictionary<string, BtsmtlGraphDocument> graphs,
        IReadOnlyDictionary<string, BtsmtlGraphVariableDeclarations> variables)
    {
        m_VariableOwner = id => variables.TryGetValue(id, out var value)
            ? value : throw new InvalidDataException($"找不到图引用的变量声明「{id}」。");
        m_Views = new BtsmtlGraphDocumentViews(id => graphs.TryGetValue(id, out var document)
            ? document : throw new InvalidDataException($"找不到独立预览所引用的图文档「{id}」。"),
            (_, node) => StandaloneAuthoring.FlowDefinition(node.TypeName, node.Json()) ?? throw new InvalidDataException(
                $"快速预览无法执行项目节点「{node.TypeName}」。请在所属项目中运行这张图。"),
            (node, definition) => new GraphNodeFields(
                new BtsmtlGraphJsonFields(node.Json(), definition.GetType(), (token, type) => token.ToObject(type)), null),
            fields => throw new InvalidDataException($"独立宿主未注册领域节点 {fields.NodeType.Name}。"),
            new BtsmtlGraphVariableKinds(m_VariableOwner));
    }

    public OrchestrationGraphContent<Float32OrchestrationValue> Compile(BtsmtlGraphDocument graph, string revision, string snapshotRevision) =>
        BtsmtlGraphDocumentCompiler.CompileFloat32InMemory(graph, revision, snapshotRevision, m_Views, m_VariableOwner);
}
