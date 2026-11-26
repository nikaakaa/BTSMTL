using BTSMTL.Orchestration;
using Value = BTSMTL.Orchestration.Float32OrchestrationValue;
using Numerics = BTSMTL.Orchestration.Float32OrchestrationNumerics;
using Storage = BTSMTL.Orchestration.OrchestrationArrayValueStorage<BTSMTL.Orchestration.Float32OrchestrationValue>;
using Host = BTSMTL.Orchestration.ManagedOrchestrationHost<BTSMTL.Orchestration.Float32OrchestrationValue,
    System.ValueTuple, BTSMTL.Orchestration.OrchestrationArrayValueStorage<BTSMTL.Orchestration.Float32OrchestrationValue>,
    BTSMTL.Orchestration.OrchestrationWorkbenchDiagnostics<BTSMTL.Orchestration.Float32OrchestrationValue>>;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneGraphExecution
{
    static readonly OrchestrationExtensionBindings<Value, ValueTuple> s_Extensions =
        OrchestrationExtensionBindings<Value, ValueTuple>.Prepare([], [], []);

    readonly PreparedOrchestrationGraph<Value, Numerics> m_Graph;
    readonly OrchestrationProgram<Value> m_Program;
    readonly OrchestrationPreparedStateLayout<Value> m_StateLayout;
    readonly OrchestrationExecutionScratchLayout m_ScratchLayout;
    readonly Dictionary<string, OrchestrationExecutionEntry> m_Entries;
    readonly int m_ContentId;
    readonly int m_TickRate;
    readonly Func<string, string> m_GraphOwner;

    public StandaloneGraphExecution(OrchestrationGraphContent<Value> graph, int tickRate, Func<string, string> graphOwner)
    {
        m_TickRate = tickRate;
        m_GraphOwner = graphOwner;
        FrozenOrchestrationIdentities identities = FrozenOrchestrationIdentities.Prepare([graph.Identities], []);
        m_ContentId = identities.Table.Bind(graph.Identity.Source.GraphId);
        var prepared = OrchestrationGraphPreparation<Value, Numerics>.Prepare(identities,
            [new(graph, graph.Identity.ExecutionIdentity, 0)], [m_ContentId]);
        m_Graph = prepared.Graphs.Span[0];
        m_Program = prepared.Programs.Span[0];
        m_Entries = new(StringComparer.Ordinal);
        foreach (ref readonly OrchestrationGraphEntry entry in m_Graph.Entries.Span)
            m_Entries.Add(identities.Table.Resolve(entry.EntryIdentityId), entry.Execution);

        var admission = new OrchestrationRootAdmission(
            new[] { new OrchestrationRootAlternative(0, m_Program.RootOperationIndex) }, 1);
        OrchestrationExecutionCapacity capacity = OrchestrationExecutionFrames<Value>.PrepareCapacity(
            prepared.Programs.Span, prepared.PreparedProgramStorages.Span, [admission], []);
        OrchestrationExecutionTickCapacity tick = OrchestrationExecutionTickCapacity.Prepare<Value>(
            prepared.Programs.Span, [m_Graph.Extensions], [new(1, 1)], capacity, []);
        OrchestrationExecutionStateCapacity state = capacity.State;
        OrchestrationExecutionStateLayout<Value> layout = Float32OrchestrationStateLayouts.CreateExecution(
            state.BindIdentity(graph.Identity.ExecutionIdentity), graph.Structure.NumericProfile.Id,
            graph.Structure.NumericProfile.AbiVersion, state.ValueCount, state.FrameCount, state.OperationStopCount,
            state.OperationCount, 1, state.SavedOutputCount, state.StateMachineCount, state.TimelineHandleCount, state.ValueCount);
        m_StateLayout = new(layout.Layout, layout.StateSegments, in state, prepared.PreparedProgramStorages,
            ReadOnlyMemory<OrchestrationValueSlotType>.Empty, new(layout.Layout.SizeBytes, 0), default);
        m_ScratchLayout = OrchestrationExecutionScratchLayout.Prepare(m_Program.View,
            in state, 0, tick.Programs.Span[0].CursorOutputs);
    }

    public QuickPreviewGraphObservation Sample(string entryId, OrchestrationTime end, CancellationToken cancellation)
    {
        cancellation.ThrowIfCancellationRequested();
        OrchestrationExecutionEntry entry = m_Entries[entryId];
        var state = OrchestrationStateBinding.BindCandidate(m_StateLayout, new byte[m_StateLayout.Layout.SizeBytes]);
        const ulong generation = 1;
        int frame = state.Frames.Insert<Storage>(0, new OrchestrationExecutionFrameState
        {
            SkillContentId = m_ContentId,
            EntryOperationIndex = m_Program.RootOperationIndex,
            OwnerOperationIndex = m_Program.RootOperationIndex,
            ParentFrameIndex = -1,
            ParentTimelineOperationIndex = -1,
            Generation = generation
        }, m_Program.Parameters.DefaultValues.Span);
        var observed = new StandaloneGraphObservations(m_Graph, m_GraphOwner);
        var diagnostics = new OrchestrationWorkbenchDiagnosticStorage<Value>(m_Program, m_Graph.Source, m_StateLayout.FrameCapacity)
        {
            Observations = observed
        };
        diagnostics.PrepareValueCapture();
        var scratch = new OrchestrationExecutionScratchMemory<Value>(in m_ScratchLayout, m_Program.View);
        var context = default(ValueTuple);
        var host = new Host(in context, new(diagnostics), s_Extensions);
        var time = OrchestrationTime.Zero;
        for (ulong tick = 0; ; tick++)
        {
            cancellation.ThrowIfCancellationRequested();
            observed.Time = time;
            var input = new OrchestrationFrameInput<Value>(tick, generation, [], [], captureValues: true,
                executionObject: OrchestrationTraceObjectIdentity.NotApplicable);
            var cursor = host.CreateCursor<Numerics>(state, 0, m_Program.View, scratch.View, frame, [], in input,
                m_Graph.Identities.Ordinals);
            OrchestrationOperationResult result;
            try
            {
                result = cursor.Advance(entry);
            }
            catch (InvalidOperationException error)
            {
                return new(time, new PreviewQuickGraphFailed(OrchestrationExecutionErrorFormatter.Describe(
                    error, in scratch.Error, m_Graph.Source.Identity.Source.GraphId, m_Graph.Source.Identity.Source.SourceRevision)));
            }

            if (result == OrchestrationOperationResult.Success)
                return new(time, new PreviewQuickGraphCompleted(observed.Series().ToArray()));
            if (result == OrchestrationOperationResult.Failure)
                return new(time, new PreviewQuickGraphFailed($"图入口「{entryId}」返回失败。"));
            time = OrchestrationTime.FromSeconds((tick + 1) / (double)m_TickRate);
            if (time > end)
                return new(end, new PreviewQuickGraphInProgress(observed.Series().ToArray()));
        }
    }
}
