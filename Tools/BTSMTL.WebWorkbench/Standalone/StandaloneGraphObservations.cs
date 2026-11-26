using System.Globalization;
using BTSMTL.Orchestration;
using BTSMTL.Timeline;
using Value = BTSMTL.Orchestration.Float32OrchestrationValue;
using Numerics = BTSMTL.Orchestration.Float32OrchestrationNumerics;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneGraphObservations : IOrchestrationValueObservationSink<Value>
{
    readonly TimelineContentUnit? m_Timeline;
    readonly OrchestrationIdentityTable m_Identities;
    readonly Func<string, string> m_GraphOwner;
    readonly ILookup<int, OrchestrationGraphPort> m_Outputs;
    readonly Dictionary<(int Operation, string Graph, string Node, string Port), string> m_InvocationPaths;
    readonly Dictionary<(bool Marker, int Clip, int Operation, int Graph, int Node, int Port), Output> m_Seen = new();

    public StandaloneGraphObservations(PreparedOrchestrationGraph<Value, Numerics> graph,
        Func<string, string> graphOwner, TimelineContentUnit? timeline = null)
    {
        m_Timeline = timeline;
        m_GraphOwner = graphOwner;
        m_InvocationPaths = graph.Sources.ToArray().Select(entry => entry.Source)
            .Where(source => source.TargetKind == OrchestrationGraphSourceTargetKind.OperationPort &&
                source.ValuePortDirection == "Output")
            .ToDictionary(source => (source.TargetIndex, source.GraphId, source.NodeId, source.PortId),
                source => source.GraphInvocationPath);
        m_Identities = graph.Identities.Table;
        m_Outputs = graph.Ports.ToArray().Where(port => !port.IsInput && !port.IsTrigger)
            .ToLookup(port => port.ValueIndex);
    }

    public OrchestrationTime Time { get; set; }

    public void Observe(in OrchestrationValueOverrideAddress address, in Value value, in OrchestrationTraceContext context,
        ReadOnlySpan<OrchestrationTraceLoopScope> loopScopes)
    {
        if (address.Kind != OrchestrationValueOverrideKind.Output)
            return;
        foreach (OrchestrationGraphPort port in m_Outputs[address.Slot])
        {
            var key = (context.Marker, context.ClipOrdinal, port.OperationIndex, port.GraphIdentityId, port.NodeIdentityId, port.PortIdentityId);
            if (!m_Seen.TryGetValue(key, out Output? output))
            {
                string? clipId = m_Timeline is null ? null : context.Marker
                    ? m_Timeline.Markers[context.ClipOrdinal].MarkerId : m_Timeline.Clips[context.ClipOrdinal].AuthoringId;
                string graph = m_Identities.Resolve(port.GraphIdentityId);
                string node = m_Identities.Resolve(port.NodeIdentityId);
                string id = m_Identities.Resolve(port.PortIdentityId);
                output = new(clipId, graph, node, id, m_InvocationPaths[(port.OperationIndex, graph, node, id)]);
                m_Seen.Add(key, output);
            }
            if (output.Samples.Count == 0 || !output.Value.Equals(value))
            {
                output.Value = value;
                var sample = new PreviewQuickGraphValue(Time.RawValue / (double)OrchestrationTime.Scale, Text(in value));
                if (output.Samples.Count > 0 && output.Samples[^1].Seconds == sample.Seconds)
                    output.Samples[^1] = sample;
                else
                    output.Samples.Add(sample);
            }
        }
    }

    public IEnumerable<PreviewQuickGraphValueSeries> Series() => m_Seen.Values.Select(output =>
        new PreviewQuickGraphValueSeries(output.ClipId, m_GraphOwner(output.GraphId), output.GraphId, output.NodeId, output.PortId,
            output.InvocationPath, output.Samples.ToArray()));

    string Text(in Value value)
    {
        var access = new Float32OrchestrationValueAccess();
        OrchestrationValueKind kind = access.Kind(in value);
        switch (kind)
        {
            case OrchestrationValueKind.Boolean:
                return access.Boolean(in value) ? "true" : "false";
            case OrchestrationValueKind.Int32:
                return access.Int32(in value).ToString(CultureInfo.InvariantCulture);
            case OrchestrationValueKind.UInt64:
                return access.UInt64(in value).ToString(CultureInfo.InvariantCulture);
            case OrchestrationValueKind.Scalar:
                return access.Scalar(in value).ToString();
            case OrchestrationValueKind.Vector2:
                var vector2 = access.Vector2(in value);
                return $"({vector2.X}, {vector2.Y})";
            case OrchestrationValueKind.Vector3:
                var vector3 = access.Vector3(in value);
                return $"({vector3.X}, {vector3.Y}, {vector3.Z})";
            case OrchestrationValueKind.Quaternion:
                var rotation = access.Quaternion(in value);
                return $"({rotation.X}, {rotation.Y}, {rotation.Z}, {rotation.W})";
            case OrchestrationValueKind.Identity:
                return m_Identities.Resolve(access.Identity(in value).Index);
            case OrchestrationValueKind.ObjectHandle:
                return access.ObjectHandle(in value).Value.ToString(CultureInfo.InvariantCulture);
            case OrchestrationValueKind.Enum:
                return access.Enum(in value).Value.ToString(CultureInfo.InvariantCulture);
            case OrchestrationValueKind.Yaw:
                return access.Yaw(in value).Degrees.ToString();
            default:
                throw new InvalidDataException($"独立宿主无法显示端口值类型 {kind}。");
        }
    }

    sealed record Output(string? ClipId, string GraphId, string NodeId, string PortId, string InvocationPath)
    {
        public Value Value { get; set; }
        public List<PreviewQuickGraphValue> Samples { get; } = [];
    }
}
