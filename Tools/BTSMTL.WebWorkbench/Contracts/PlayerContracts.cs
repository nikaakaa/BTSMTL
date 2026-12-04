using System.Text.Json;
using System.Text.Json.Serialization;

namespace BTSMTL.WebWorkbench;

[JsonConverter(typeof(PlayerExecutionModeConverter))]
public enum PlayerExecutionMode { Batch, Interactive }
public sealed class PlayerExecutionModeConverter() : JsonStringEnumConverter<PlayerExecutionMode>(JsonNamingPolicy.CamelCase, false);

[JsonConverter(typeof(PlayerObservationChannelConverter))]
public enum PlayerObservationChannel { Logic, Bones, Camera, Physics, Graph, StateMachine, Timeline, Blackboard, Ports, Input, Images }
public sealed class PlayerObservationChannelConverter() : JsonStringEnumConverter<PlayerObservationChannel>(JsonNamingPolicy.CamelCase, false);

[JsonConverter(typeof(PlayerPreviewModeConverter))]
public enum PlayerPreviewMode { Off, Quick, Real }
public sealed class PlayerPreviewModeConverter() : JsonStringEnumConverter<PlayerPreviewMode>(JsonNamingPolicy.CamelCase, false);

public sealed record PlayerPreviewRequest([property: JsonRequired] Guid RequestId,
    [property: JsonRequired] string PlayerBuildId, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] JsonElement ProjectParameters,
    [property: JsonRequired] string OutputDirectory, int Width = PlayerPreviewRequest.DefaultWidth,
    int Height = PlayerPreviewRequest.DefaultHeight, int Quality = 75,
    PlayerObservationChannel[]? Channels = null, PlayerPreviewMode? Mode = null)
{
    public const int DefaultWidth = 1280;
    public const int DefaultHeight = 720;
}

public sealed record PlayerPreviewCreationRequest([property: JsonRequired] Guid RequestId,
    [property: JsonRequired] JsonElement ProjectParameters, int Width = PlayerPreviewRequest.DefaultWidth,
    int Height = PlayerPreviewRequest.DefaultHeight);

public sealed record PlayerPreviewCreationOptions(Guid RequestId, string PlayerBuildId, JsonElement ProjectParameters,
    string OutputDirectory, int Width, int Height, int Quality, string FrameRangeBasis,
    PlayerObservationChannel[] Channels, PlayerPreviewMode Mode);

public sealed record PlayerRecordingSelection(string? PlayerBuildId,
    [property: JsonRequired] PlayerPreviewCreationRequest Creation);

public sealed record StartLivePlayerRequest([property: JsonRequired] Guid RequestId,
    [property: JsonRequired] string PlayerBuildId, int Width = 1280, int Height = 720, bool HideWindow = false);

public sealed record SwapLivePlayerRequest([property: JsonRequired] string PlayerBuildId);

public sealed record LoadPlayerPreviewRequest([property: JsonRequired] Guid CommandId,
    [property: JsonRequired] JsonElement Content, [property: JsonRequired] PlayerObservationChannel[] Channels,
    PlayerExecutionMode ExecutionMode = PlayerExecutionMode.Interactive, int Quality = 75);

public sealed record PlayerPreviewTarget(Guid LiveId, string PlayerBuildId, Guid LoadCommandId, JsonElement Content,
    PlayerObservationChannel[]? Channels);

public sealed record PlayerContentRefreshTarget([property: JsonRequired] Guid RequestId,
    [property: JsonRequired] Guid LiveId, [property: JsonRequired] JsonElement ProjectParameters,
    [property: JsonRequired] PlayerObservationChannel[] Channels);

public sealed record PlayerOperationPhase(string Stage, double Milliseconds);
