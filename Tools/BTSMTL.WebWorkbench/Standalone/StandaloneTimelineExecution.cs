using BTSMTL.Orchestration;
using BTSMTL.Timeline;
using BTSMTL.Timeline.Runtime;
using Value = BTSMTL.Orchestration.Float32OrchestrationValue;
using Numerics = BTSMTL.Orchestration.Float32OrchestrationNumerics;
using Host = BTSMTL.Orchestration.ManagedOrchestrationHost<BTSMTL.Orchestration.Float32OrchestrationValue,
    System.ValueTuple, BTSMTL.Orchestration.OrchestrationArrayValueStorage<BTSMTL.Orchestration.Float32OrchestrationValue>,
    BTSMTL.Orchestration.OrchestrationWorkbenchDiagnostics<BTSMTL.Orchestration.Float32OrchestrationValue>>;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneTimelineExecution : ITimelineRuntimeDependencyResolver
{
    readonly TimelineContentUnit m_Content;
    readonly string m_Revision;
    readonly FrozenOrchestrationIdentities m_Identities;
    readonly OrchestrationGraphPreparation<Value, Numerics> m_Graphs;
    readonly Dictionary<string, string> m_GraphRevisions;
    readonly Dictionary<string, OrchestrationTimelineGraphBinding> m_GraphBindings;
    readonly ReadOnlyMemory<OrchestrationExtensionReference>[] m_Extensions;
    readonly PreparedTimeline m_Prepared;
    readonly int m_SourceId;
    readonly int m_TickRate;
    readonly Func<string, string> m_GraphOwner;

    sealed record PreparedTimeline(OrchestrationTimelinePreparedRoot Root, OrchestrationExecutionCapacity ExecutionCapacity,
        OrchestrationExecutionTickCapacity TickCapacity, OrchestrationTimelinePreparedCapacity TimelineCapacity,
        OrchestrationTimelineStateLayout<OrchestrationTimelinePlaybackState<OrchestrationTime>> TimelineLayout,
        OrchestrationPreparedStateLayout<Value> Layout);

    public StandaloneTimelineExecution(TimelineContentUnit content, string revision,
        OrchestrationGraphContent<Value>[] graphs, int tickRate, Func<string, string> graphOwner)
    {
        m_Content = content;
        m_Revision = revision;
        m_TickRate = tickRate;
        m_GraphOwner = graphOwner;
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
        m_GraphBindings = new(StringComparer.Ordinal);
        m_Extensions = new ReadOnlyMemory<OrchestrationExtensionReference>[graphs.Length];
        for (int index = 0; index < graphs.Length; index++)
        {
            m_GraphBindings.Add(graphs[index].Identity.Source.GraphId,
                OrchestrationTimelineGraphBinding.Prepare(index, m_Graphs.Graphs.Span[index]));
            m_Extensions[index] = m_Graphs.Graphs.Span[index].Extensions;
        }
        m_Prepared = PrepareTimeline(content);
    }

    PreparedTimeline PrepareTimeline(TimelineContentUnit content)
    {
        TimelineRuntimePreparedContent prepared = TimelineRuntimePreparation.PrepareContent(
            content, TimelineRuntimeNumericTarget.Float32, [], domainResolver: null, this, m_Identities.Table);
        if (prepared.Status != TimelineRuntimePreparationStatus.Ready)
            throw new InvalidDataException(string.Join(Environment.NewLine, prepared.Errors));
        OrchestrationTimelinePreparedEntries entries = OrchestrationTimelineContentPreparation.PrepareRootEntries(prepared, m_GraphBindings);
        var mode = content.Loop ? OrchestrationTimelinePlaybackMode.Loop : OrchestrationTimelinePlaybackMode.Once;
        if (!OrchestrationTimelineContentPreparation.TryPrepareFloat32Root(
                new TimelinePreviewRootIdentity(null, content.AuthoringId), prepared, mode, entries, m_Graphs.Programs.Span,
                m_Extensions, m_TickRate, out var root, out var issues))
            throw new InvalidDataException(string.Join(Environment.NewLine, issues.ToArray().Select(issue =>
                $"Timeline「{content.Name}」{issue.Domain} 片段 {issue.ClipOrdinal}: {issue.Kind}")));

        var (executionCapacity, tickCapacity, timelineCapacity) = root.PrepareRuntimeCapacities(
            m_Graphs.Programs.Span, m_Graphs.PreparedProgramStorages.Span, m_Extensions);
        OrchestrationExecutionStateCapacity capacity = executionCapacity.State;
        var (composite, timelineLayout) = timelineCapacity.CreateFloat32RootLayout(m_Revision, in capacity);
        var layout = new OrchestrationPreparedStateLayout<Value>(composite.Layout, composite.StateSegments, in capacity,
            m_Graphs.PreparedProgramStorages, ReadOnlyMemory<OrchestrationValueSlotType>.Empty, composite.GetTimelineRegion(),
            timelineLayout.Layout);
        return new(root, executionCapacity, tickCapacity, timelineCapacity, timelineLayout, layout);
    }

    public PreviewQuickGraphValueSeries[] Sample(TimelineContentUnit content, OrchestrationTime end, CancellationToken cancellation)
    {
        PreparedTimeline prepared = ReferenceEquals(content, m_Content) ? m_Prepared : PrepareTimeline(content);
        var memory = new byte[prepared.Layout.Layout.SizeBytes];
        var execution = new OrchestrationTimelineRootExecution<Value, Numerics, ValueTuple, Host, Bindings>(
            prepared.Root, m_Graphs, prepared.TimelineLayout, prepared.TimelineCapacity, prepared.ExecutionCapacity,
            prepared.TickCapacity, m_SourceId, new());
        var observations = new StandaloneGraphObservations[m_Graphs.Graphs.Length];
        for (int i = 0; i < observations.Length; i++)
        {
            var diagnostics = execution.Diagnostics(i);
            var observation = new StandaloneGraphObservations(m_Graphs.Graphs.Span[i], m_GraphOwner, content);
            observations[i] = observation;
            diagnostics.PrepareValueCapture();
            diagnostics.Observations = observation;
        }

        var candidate = OrchestrationStateBinding.BindCandidate(prepared.Layout, memory);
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
                throw new InvalidOperationException($"Timeline「{content.Name}」的逻辑推进在第 {position} 帧失败。");
            var state = execution.ReadPlayback(candidate, playback);
            var reason = state.Progress.State == OrchestrationTimelinePlaybackStatus.Completed
                ? TimelinePresentationSampleReason.Completed : TimelinePresentationSampleReason.Advance;
            var sample = new TimelineRuntimePresentationSample(tick, in state, reason, false);
            var source = TimelineRuntimePresentationSource.FromUnexecutedPlayback(playback, in state.Start, in sample);
            float delta = (time - previous).AsSingle;
            if (!execution.TryPresent(candidate, in source, tick, delta, 1f, stops, out _))
                throw new InvalidOperationException($"Timeline「{content.Name}」在第 {position} 帧未生成表现采样。");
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
