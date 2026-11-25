using BTSMTL.Orchestration;
using BTSMTL.Timeline;
using BTSMTL.Timeline.Runtime;
using ThirdPersonSimulation;
using Value = BTSMTL.Orchestration.Float32OrchestrationValue;
using Numerics = BTSMTL.Orchestration.Float32OrchestrationNumerics;
using Host = BTSMTL.Orchestration.ManagedOrchestrationHost<BTSMTL.Orchestration.Float32OrchestrationValue,
    System.ValueTuple, BTSMTL.Orchestration.OrchestrationArrayValueStorage<BTSMTL.Orchestration.Float32OrchestrationValue>,
    BTSMTL.Orchestration.OrchestrationWorkbenchDiagnostics<BTSMTL.Orchestration.Float32OrchestrationValue>>;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneTimelineExecution : ITimelineRuntimeDependencyResolver, ITimelineDomainBindingResolver
{
    readonly TimelineContentUnit m_Content;
    readonly FrozenOrchestrationIdentities m_Identities;
    readonly OrchestrationGraphPreparation<Value, Numerics> m_Graphs;
    readonly Dictionary<string, string> m_GraphRevisions;
    readonly OrchestrationTimelinePreparedRoot m_Root;
    readonly OrchestrationExecutionCapacity m_ExecutionCapacity;
    readonly OrchestrationExecutionTickCapacity m_TickCapacity;
    readonly OrchestrationTimelinePreparedCapacity m_TimelineCapacity;
    readonly OrchestrationTimelineStateLayout<OrchestrationTimelinePlaybackState<OrchestrationTime>> m_TimelineLayout;
    readonly OrchestrationPreparedStateLayout<Value> m_Layout;
    readonly int m_SourceId;
    readonly int m_TickRate;

    public StandaloneTimelineExecution(TimelineContentUnit content, string revision,
        OrchestrationGraphContent<Value>[] graphs, int tickRate)
    {
        m_Content = content;
        m_TickRate = tickRate;
        var texts = new[] { content.Identity, content.AuthoringId, content.Revision }
            .Concat(content.Clips.Select(clip => clip.AuthoringId))
            .Concat(content.Dependencies.Select(dependency => dependency.Identity));
        var tables = new[] { OrchestrationIdentityPublication.Create(texts) }
            .Concat(graphs.Select(graph => graph.Identities)).ToArray();
        m_Identities = FrozenOrchestrationIdentities.Prepare(tables, []);
        m_SourceId = m_Identities.Table.Bind(content.AuthoringId);
        var sources = graphs.Select((graph, index) =>
            new OrchestrationProgramSource<Value>(graph, graph.Identity.ExecutionIdentity, index + 1)).ToArray();
        int[] programIds = graphs.Select(graph => m_Identities.Table.Bind(graph.Identity.Source.GraphId)).ToArray();
        m_Graphs = OrchestrationGraphPreparation<Value, Numerics>.Prepare(m_Identities, sources, programIds);
        m_GraphRevisions = graphs.ToDictionary(graph => graph.Identity.Source.GraphId, graph => graph.Identity.Source.SourceRevision,
            StringComparer.Ordinal);
        var graphBindings = new Dictionary<string, OrchestrationTimelineGraphBinding>(StringComparer.Ordinal);
        var extensions = new ReadOnlyMemory<OrchestrationExtensionReference>[graphs.Length];
        for (int index = 0; index < graphs.Length; index++)
        {
            graphBindings.Add(graphs[index].Identity.Source.GraphId,
                OrchestrationTimelineGraphBinding.Prepare(index, m_Graphs.Graphs.Span[index]));
            extensions[index] = m_Graphs.Graphs.Span[index].Extensions;
        }

        TimelineRuntimePreparedContent prepared = TimelineRuntimePreparation.PrepareContent(
            content, TimelineRuntimeNumericTarget.Float32, [], this, this, m_Identities.Table);
        if (prepared.Status != TimelineRuntimePreparationStatus.Ready)
            throw new InvalidDataException(string.Join(Environment.NewLine, prepared.Errors));
        OrchestrationTimelinePreparedEntries entries = OrchestrationTimelineContentPreparation.PrepareRootEntries(prepared, graphBindings);
        var mode = content.Loop ? OrchestrationTimelinePlaybackMode.Loop : OrchestrationTimelinePlaybackMode.Once;
        if (!OrchestrationTimelineContentPreparation.TryPrepareRoot(
                new TimelinePreviewRootIdentity(null, content.AuthoringId), prepared, mode, entries, m_Graphs.Programs.Span,
                extensions, new Float32OrchestrationValueAccess(), new Float32SimulationMath(),
                new TimelineRuntimeFloat32TimeProjection(), tickRate, out m_Root, out var issues))
            throw new InvalidDataException(string.Join(Environment.NewLine, issues.ToArray().Select(issue =>
                $"Timeline「{content.Name}」{issue.Domain} 片段 {issue.ClipOrdinal}: {issue.Kind}")));

        OrchestrationRootAdmission[] admissions = [.. m_Root.Logic.Admissions.Span, .. m_Root.Presentation.Admissions.Span];
        m_ExecutionCapacity = OrchestrationExecutionFrames<Value>.PrepareCapacity(
            m_Graphs.Programs.Span, m_Graphs.PreparedProgramStorages.Span, admissions, []);
        var budgets = new OrchestrationProgramTickBudget[graphs.Length];
        for (int index = 0; index < budgets.Length; index++)
            budgets[index] = new(checked(m_Root.Logic.TickBudgets.Span[index].OuterInvocationCount +
                m_Root.Presentation.TickBudgets.Span[index].OuterInvocationCount), 0);
        m_TickCapacity = OrchestrationExecutionTickCapacity.Prepare(m_Graphs.Programs.Span, extensions,
            budgets, m_ExecutionCapacity, []);
        m_TimelineCapacity = OrchestrationTimelinePreparedCapacity.Prepare<OrchestrationTime>(
            [m_Root.Logic.Content, m_Root.Presentation.Content], m_ExecutionCapacity, 1);
        SimulationNumericProfile numeric = Float32SimulationNumericProfile.Value;
        OrchestrationExecutionStateCapacity capacity = m_ExecutionCapacity.State;
        StableHash identity = capacity.BindIdentity(StableHash.Compute(revision));
        m_TimelineLayout = m_TimelineCapacity.CreateLayout<OrchestrationTimelinePlaybackState<OrchestrationTime>>(
            identity, numeric.Id, numeric.AbiVersion, Float32OrchestrationStateLayouts.CreateTimeline);
        var blackboard = Float32OrchestrationStateLayouts.CreateBlackboard(identity, numeric.Id, numeric.AbiVersion, 0, 0);
        var execution = Float32OrchestrationStateLayouts.CreateExecution(identity, numeric.Id, numeric.AbiVersion,
            capacity.ValueCount, capacity.FrameCount, capacity.OperationStopCount, capacity.OperationCount, 1,
            capacity.SavedOutputCount, capacity.StateMachineCount, capacity.TimelineHandleCount, capacity.ValueCount);
        var composite = Float32OrchestrationStateLayouts.CreateComposite(identity, numeric.Id, numeric.AbiVersion,
            blackboard, execution, m_TimelineLayout);
        m_Layout = new(composite.Layout, composite.StateSegments, in capacity, m_Graphs.PreparedProgramStorages,
            ReadOnlyMemory<OrchestrationValueSlotType>.Empty, composite.GetTimelineRegion(), m_TimelineLayout.Layout);
    }

    public PreviewQuickGraphValueSeries[] Sample(OrchestrationTime end, CancellationToken cancellation)
    {
        var memory = new byte[m_Layout.Layout.SizeBytes];
        var execution = new OrchestrationTimelineRootExecution<Value, Numerics, ValueTuple, Host, Bindings>(
            m_Root, m_Graphs, in m_TimelineLayout, in m_TimelineCapacity, m_ExecutionCapacity, m_TickCapacity, m_SourceId, new());
        var observations = new StandaloneTimelineObservations[m_Graphs.Graphs.Length];
        for (int i = 0; i < observations.Length; i++)
        {
            var diagnostics = execution.Diagnostics(i);
            var observation = new StandaloneTimelineObservations(m_Content, m_Graphs.Graphs.Span[i], m_Identities.Table);
            observations[i] = observation;
            diagnostics.PrepareValueCapture();
            diagnostics.Observations = observation;
        }

        var candidate = OrchestrationStateBinding.BindCandidate(m_Layout, memory);
        int playback = execution.Start(candidate, 0, 1, 0, 1, OrchestrationTime.Zero);
        OrchestrationTime previous = OrchestrationTime.Zero;
        OrchestrationTime tickRate = OrchestrationTime.FromInt32(m_TickRate);
        for (int position = 0; ; position++)
        {
            cancellation.ThrowIfCancellationRequested();
            ulong tick = checked((ulong)position + 1);
            OrchestrationTime time = OrchestrationTime.Min(OrchestrationTime.FromInt32(position) / tickRate, end);
            foreach (var observation in observations)
                observation.Time = time;
            var step = OrchestrationTimelineStep<OrchestrationTime>.FromClockInterval(tick,
                previous, time, OrchestrationTime.One, paused: position == 0, m_SourceId);
            var stop = new OrchestrationStopContext((uint)OrchestrationStopCause.None, OrchestrationStopMode.Request, tick, -1, -1);
            ReadOnlySpan<OrchestrationStopContext> stops = System.Runtime.InteropServices.MemoryMarshal.CreateReadOnlySpan(ref stop, 1);
            if (execution.AdvanceLogic(candidate, playback, in step, stops) == OrchestrationOperationResult.Failure)
                throw new InvalidOperationException($"Timeline「{m_Content.Name}」的逻辑推进在第 {position} 帧失败。");
            var state = execution.ReadPlayback(candidate, playback);
            var reason = state.Progress.State == OrchestrationTimelinePlaybackStatus.Completed
                ? TimelinePresentationSampleReason.Completed : TimelinePresentationSampleReason.Advance;
            var sample = new TimelineRuntimePresentationSample(tick, in state, reason, false);
            var source = TimelineRuntimePresentationSource.FromUnexecutedPlayback(playback, in state.Start, in sample);
            float delta = (time - previous).AsSingle;
            if (!execution.TryPresent(candidate, in source, tick, delta, 1f, stops, out _))
                throw new InvalidOperationException($"Timeline「{m_Content.Name}」在第 {position} 帧未生成表现采样。");
            execution.Presentation.CommitPresentationFrame(tick);
            if (time == end || state.Progress.State == OrchestrationTimelinePlaybackStatus.Completed)
                break;
            previous = time;
        }

        return observations.SelectMany(observation => observation.Series()).ToArray();
    }

    bool ITimelineRuntimeDependencyResolver.TryResolve(TimelineContentDependency dependency, TimelineRuntimeNumericTarget target,
        out TimelineRuntimeDependencyHandle handle, out string error)
    {
        if (dependency.Kind == TimelineGraphBinding.TreeDependencyKind &&
            m_GraphRevisions.TryGetValue(TimelineGraphBinding.GraphAuthoringId(dependency.Identity), out string? revision) &&
            revision == dependency.ContentHash)
        {
            error = "";
            handle = new(m_Identities.Table.Bind(dependency.Identity));
            return true;
        }
        handle = TimelineRuntimeDependencyHandle.Invalid;
        error = $"独立宿主没有依赖「{dependency.Identity}」的对应编译修订。";
        return false;
    }

    bool ITimelineDomainBindingResolver.TryResolve(TimelineBindingDeclaration declaration, TimelineBindingValue value,
        out TimelineBindingHandle handle, out string error)
    {
        handle = default;
        error = $"独立宿主未提供「{declaration.BindingId}」的场景绑定。";
        return false;
    }

    struct Bindings : IOrchestrationTimelineRootBindings<Value, ValueTuple, Host>
    {
        static readonly OrchestrationExtensionBindings<Value, ValueTuple> s_Extensions =
            OrchestrationExtensionBindings<Value, ValueTuple>.Prepare([], [], []);
        IOrchestrationTimelineClipExitDispatcher<ValueTuple> m_ClipExit;

        public void PrepareProgram(TimelineExecutionDomain domain, int programIndex,
            IOrchestrationTimelineClipExitDispatcher<ValueTuple> clipExit) => m_ClipExit = clipExit;

        public Host CreateHost(TimelineExecutionDomain domain, int programIndex, in ValueTuple context,
            OrchestrationWorkbenchDiagnosticStorage<Value> diagnostics) =>
            new(in context, new OrchestrationWorkbenchDiagnostics<Value>(diagnostics), s_Extensions, clipExit: m_ClipExit);

        public ValueTuple CreateContext(TimelineExecutionDomain domain, int programIndex, int frameSlot,
            in OrchestrationExecutionFrameState frame, OrchestrationTimelineInvocationMetadata? invocation) => default;

        public OrchestrationFrameInput<Value> ReadInput(TimelineExecutionDomain domain, int programIndex, ulong tick,
            in OrchestrationExecutionFrameState frame) =>
            new(tick, frame.Generation, [], [], captureValues: true, executionObject: OrchestrationTraceObjectIdentity.NotApplicable);

        public ReadOnlySpan<int> CharacterValueSlots(int programIndex) => [];

        public OrchestrationOperationResult ReleaseInvocation(TimelineExecutionDomain domain,
            in OrchestrationTimelineInvocationMetadata metadata, in OrchestrationTimelineInvocationFacts invocation,
            in OrchestrationExecutionFrameState frame, ref ValueTuple context) => OrchestrationOperationResult.Success;

        public void ConsumeOutputs(TimelineExecutionDomain domain, int programIndex, OrchestrationTimelineInvocationMetadata? metadata,
            in OrchestrationExecutionFrameState frame, in ValueTuple context, ReadOnlySpan<OrchestrationOutputRequest> requests,
            ReadOnlySpan<Value> values, in OrchestrationTraceContext traceContext) { }

        public bool SupportsPresentationSampleKind(string contractKind) => false;
        public Func<TimelineRuntimePreparedContent, OrchestrationTimelinePlaybackMode,
            IOrchestrationTimelineRootLogicSamples<Value>> LogicSamples => null!;

        public void SamplePresentation(in TimelineRuntimePresentationFrame frame) { }
    }
}
