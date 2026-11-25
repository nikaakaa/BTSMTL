using ThirdPersonSimulation;

namespace BTSMTL.Orchestration
{
    public interface IOrchestrationGraphContentFactory<TValue> where TValue : unmanaged
    {
        string EncodingContract { get; }
        StableHash EncodingIdentity { get; }
        OrchestrationGraphContent<TValue> Create(GraphCompilationIdentity source,
            OrchestrationGraphStructure structure, OrchestrationGraphParameters<TValue> parameters,
            OrchestrationGraphSourceMap sources, OrchestrationGraphContent<TValue> previous);
    }

    public interface IOrchestrationGraphContentEncoding<TValue> : IOrchestrationGraphContentFactory<TValue>
        where TValue : unmanaged
    {
        byte[] WriteIdentity(GraphExecutionIdentity identity);
        GraphExecutionIdentity ReadIdentity(byte[] bytes);
        OrchestrationGraphContentBlocks WriteBlocks(OrchestrationGraphContent<TValue> content);
        OrchestrationGraphContent<TValue> ReadBlocks(OrchestrationGraphContentBlocks blocks,
            GraphExecutionIdentity expected);
        byte[] Write(OrchestrationGraphContent<TValue> content);
        OrchestrationGraphContent<TValue> Read(byte[] bytes, GraphExecutionIdentity expected);
    }
}
