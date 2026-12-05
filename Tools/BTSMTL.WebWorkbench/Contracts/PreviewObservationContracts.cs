namespace BTSMTL.WebWorkbench;

public sealed record PreviewField(string DisplayName, string Value);
public sealed record PreviewAuthoringLocation(string DisplayName, string DocumentId, string ElementId)
{
    public PreviewExecutionCall? Call { get; init; }
}
public sealed record PreviewRecord(string DisplayName, PreviewField[] Fields, string RawJson,
    PreviewAuthoringLocation[] Locations);
public sealed record PreviewSection(string DisplayName, string EmptyMessage, PreviewRecord[] Records);
public sealed record PreviewConsistency(string DisplayName, string Value);
public sealed record PreviewPose(double[] Position, double[] Rotation);
public sealed record PreviewActor(string Id, string DisplayName, PreviewPose Root, PreviewField[] Fields, string RawJson);
public sealed record PreviewShapePart(int ShapeIndex, PreviewPose LocalPose);
public sealed record PreviewShape(string Identity, string Kind, double Radius, double HalfLength,
    double[] HalfExtents, double[][] Vertices, PreviewShapePart[] Parts);
public sealed record PreviewWorldCollider(string Identity, string Kind, PreviewPose Pose,
    double Radius, double HalfLength, double[] HalfExtents, bool IsTrigger);
public sealed record PreviewTriangle(double[] A, double[] B, double[] C);
public sealed record PreviewActorCollider(string ActorId, double Radius, double HalfLength, double[] CenterOffset);
public sealed record PreviewGeometry(string RunId, string ContentRevision, PreviewWorldCollider[] World,
    PreviewTriangle[] WorldTriangles, PreviewActorCollider[] Actors, PreviewShape[] Shapes, string RawJson);
public sealed record PreviewSweepSegment(int ShapeIndex, PreviewPose Start, PreviewPose End);
public sealed record PreviewSweep(PreviewSweepSegment[] Segments, PreviewSweepSegment[] Targets,
    int ObjectSlot, string ExecutionObjectHandle, string SettlementObjectHandle, string? ActorId);
public sealed record PreviewContact(double[] Point, double[] Normal)
{
    public string? Kind { get; init; }
    public string? ActorId { get; init; }
    public string? Purpose { get; init; }
    public int? ObjectSlot { get; init; }
    public string? ExecutionObjectHandle { get; init; }
    public string? SettlementObjectHandle { get; init; }
}
public sealed record PreviewFrameGeometry(PreviewSweep[] Sweeps, PreviewContact[] Contacts);
public sealed record PreviewFrame(string HostFrame, double Seconds, PreviewActor[] Actors,
    string[] Channels, PreviewConsistency? Consistency, PreviewField[] Fields,
    PreviewSection[] Sections, PreviewFrameGeometry Geometry, string RawJson)
{
    public PreviewRouteFrame? Route { get; init; }
    public PreviewFrameSource? Source { get; init; }
    public PreviewObservationAvailability[] Availability { get; init; } = [];
}
public sealed record PreviewExecutionIdentity(string? Kind, string? Identity, string? PlayerBuildId,
    string? EditorAssemblyMvid);
public sealed record PreviewPosition(string HostFrame);
public sealed record PreviewTransportAction(string Action, bool Available, string Reason, PreviewPosition? Target);
public sealed record PreviewClock(PreviewPosition Position, double Seconds, string PositionDisplayName,
    PreviewPosition? RequestedPosition, PreviewField[] Fields);
public sealed record PreviewContentIdentity(string Kind, string Revision, string? DocumentId,
    string? ContentIdentity, string? ContentRevision, string? BindingRevision);
public sealed record PreviewFrameSource(PreviewExecutionIdentity Execution, string ContentRevision, string? SceneRevision,
    string? InputSource, string? InputRevision, PreviewClock Clock)
{
    public Guid? LoadCommandId { get; init; }
    public string? Sequence { get; init; }
    public PreviewContentIdentity? Content { get; init; }
    public string? AdoptedMode { get; init; }
}
public sealed record PreviewSummary(string RunId, string ContentRevision, string FrameDisplayName,
    string FirstFrame, string LastFrame, int FrameCount, string[] Channels, bool GeometryAvailable,
    PreviewField[] Fields, string RawJson)
{
    public required PreviewExecutionIdentity Execution { get; init; }
    public double? FrameStepSeconds { get; init; }
    public int? FirstImageFrameIndex { get; init; }
    public string SceneRevision { get; init; } = string.Empty;
    public string InputSource { get; init; } = string.Empty;
    public string? InputRevision { get; init; }
    public PreviewObservationAvailability[] Availability { get; init; } = [];
    public string? AdoptedMode { get; init; }
}
public sealed record PreviewPage<T>(T[] Items, int Total, int? NextOffset);
public sealed record PreviewRoutePlayback(string DocumentId, double CursorSeconds, string Status)
{
    public PreviewExecutionCall? Call { get; init; }
    public string? Domain { get; init; }
}
public readonly record struct PreviewRoutePlaybackFrame(double Seconds, PreviewRoutePlayback[] Playbacks);
public sealed record PreviewRouteFrame(string HostFrame, double Seconds, PreviewRoutePlayback[] Playbacks,
    PreviewAuthoringLocation[] Active)
{
    public PreviewNodeOccurrence[] Nodes { get; init; } = [];
    public PreviewEdgeOccurrence[] Edges { get; init; } = [];
    public PreviewPortSample[] Ports { get; init; } = [];
    public PreviewObservationAvailability[] Availability { get; init; } = [];
}
// 执行实例：运行一份根图的一个对象。子实例记父实例与生出它的指令位置；快速推演与真实运行都按这张表交出路线。
public sealed record PreviewRouteInstance(int Id, int? Parent, string Carrier, string Root, string? DocumentPath,
    double Start, double End, string? EndReason, PreviewQuickLocation? Command);
// 真实运行的一次 Timeline 播放：首末出现的录制帧秒数与本地播放位置。
public sealed record PreviewRouteSegment(int Instance, string TimelineId, double Start, double End,
    double LocalStart, double LocalEnd);
// 整份档案按执行实例分道的路线；FrameSeconds 按录制帧序号给出秒数，供按时间定位录制帧。
public sealed record PreviewRouteLanes(PreviewRouteInstance[] Instances, PreviewRouteSegment[] Segments,
    double[] FrameSeconds);
public sealed record PreviewObservationPage(string RunId, string ContentRevision, string[] Channels,
    string FirstFrame, string LastFrame, int Offset, int Total, int? NextOffset, PreviewFrame[] Items);
public sealed record PreviewQueryField(string Name, string DisplayName, string InputType, string Placeholder);
public sealed record PreviewNumberInput(string Name, string DisplayName, string Minimum, string Step, string InitialValue);
public sealed record PreviewPlayerAvailability(bool Available, string? Reason)
{
    public const string MissingAdapterReason = "未注册项目播放器适配。";
}
public sealed record PreviewHostDescription(string DisplayName, string FrameDisplayName,
    PreviewQueryField[] Filters, PreviewNumberInput InputLimit)
{
    public bool QuickAuthoring { get; init; }
    public string? DefaultMode { get; init; }
    public PreviewModeAvailability[] Modes { get; init; } = [];
    public PreviewPlayerAvailability Player { get; init; } = new(false, PreviewPlayerAvailability.MissingAdapterReason);
    public bool ArchiveAvailable { get; init; }
}
