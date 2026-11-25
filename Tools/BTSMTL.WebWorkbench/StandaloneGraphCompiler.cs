using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using BTSMTL.Orchestration;
using ThirdPersonSimulation;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneGraphCompiler(IReadOnlyDictionary<string, BtsmtlGraphDocument> graphs,
    IReadOnlyDictionary<string, BtsmtlGraphVariableDeclarations> variables)
{
    const string NumericTarget = "Float32";
    static readonly ContentFactory s_Factory = new();

    public OrchestrationGraphContent<Float32OrchestrationValue> Compile(BtsmtlGraphDocument graph, string revision)
    {
        GraphExecutionDependency variables = VariableOwner(graph.VariableOwnerId).CompilationDependency;
        var domain = new BtsmtlOrchestrationCompilationDomain<Float32OrchestrationValue, Float32Scalar>(
            new ProgramStateSchema(), null, null, s_Factory, _ => StableHash.Compute(revision, variables.Revision));
        var identity = new GraphCompilationIdentity(graph.AuthoringId, revision, s_Factory.EncodingContract,
            GraphNodeSemanticContract.Identity, NumericTarget,
            typeof(BtsmtlGraphDocumentCompiler<,>).Assembly.ManifestModule.ModuleVersionId.ToString("D"),
            [variables]);
        var views = new BtsmtlGraphDocumentViews(id => graphs.TryGetValue(id, out var document)
            ? document : throw new InvalidDataException($"找不到 Timeline 图文档「{id}」。"),
            (_, node) => Activator.CreateInstance(StandaloneAuthoring.CoreFlowType(node.TypeName)),
            (node, definition) => new GraphNodeFields(
                new BtsmtlGraphJsonFields(node.Json(), definition.GetType(), (token, type) => token.ToObject(type)), null),
            fields => throw new InvalidDataException($"独立宿主未注册领域节点 {fields.NodeType.Name}。"),
            new BtsmtlGraphVariableKinds(VariableOwner));
        var compiler = new BtsmtlGraphDocumentCompiler<Float32OrchestrationValue, Float32Scalar>(graph, views,
            VariableOwner, [PipelineBlackboardVariableScope.Graph], identity.SourceRevision, new SimulationCompileReport(), domain);
        return compiler.Build<Float32Vector2, Float32Vector3, Float32Yaw, Float32Quaternion,
            Float32OrchestrationValueAccess, BtsmtlFloat32OrchestrationLowering>(identity, new([]));
    }

    BtsmtlGraphVariableDeclarations VariableOwner(string id) => variables.TryGetValue(id, out var value)
        ? value : throw new InvalidDataException($"找不到图引用的变量声明「{id}」。");

    sealed class ContentFactory : IOrchestrationGraphContentFactory<Float32OrchestrationValue>
    {
        public string EncodingContract => "btsmtl.workbench.in-memory/1";
        public StableHash EncodingIdentity => StableHash.Compute(EncodingContract);

        public OrchestrationGraphContent<Float32OrchestrationValue> Create(GraphCompilationIdentity source,
            OrchestrationGraphStructure structure, OrchestrationGraphParameters<Float32OrchestrationValue> parameters,
            OrchestrationGraphSourceMap sources, OrchestrationGraphContent<Float32OrchestrationValue> previous)
        {
            StableHash revision = StableHash.Compute(source.GraphId, source.SourceRevision,
                source.CompilationContract, source.NodeContract, source.NumericTarget, parameters.SourceIdentity.Value);
            var identity = new GraphExecutionIdentity(source, StableHash.Compute("structure", revision.Value),
                parameters.SourceIdentity, StableHash.Compute("parameters", revision.Value),
                StableHash.Compute("state", revision.Value), StableHash.Compute("source", revision.Value));
            return new(identity, structure, parameters, sources);
        }
    }
}
