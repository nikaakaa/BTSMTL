using System.Text.Json.Nodes;
using BTSMTL.Compilation.Analysis;
using BTSMTL.Orchestration;
using BTSMTL.Timeline;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

sealed record QuickRetime(TimelineContentUnit Timeline, TimelineStaticRoute Route, PreviewQuickPlan Plan,
    double ReadMs, double RouteMs);

// 每个 Timeline 首次改时时读取作者模型，后续候选从作业捕获的时间恢复再应用本次编辑。
// 时间候选只参与本次路线；采用后与上次已采用的内容交换，旧对象可供下一次候选复用。
sealed class QuickRetimeSource(IPreviewQuickCapture capture, IPreviewQuickEnvironment actor, QuickPreviewCompilation compiled,
    QuickPreviewInputSchedule input, string? graphId, QuickPreviewInstances instances)
{
    readonly Dictionary<string, AuthoredTimeline> m_Authored = new(StringComparer.Ordinal);

    sealed record AuthoredTimeline(TimelineData Timeline, Dictionary<string, Clip> Clips,
        Dictionary<string, TimelineClipTimeRange> Captured, int[] Slots)
    {
        public TimelineContentUnit? Candidate { get; set; }
        public TimelineContentUnit? Adopted { get; set; }
    }

    public QuickRetime Retime(PreviewQuickRetimeRequest request, CancellationToken cancellation)
    {
        long started = System.Diagnostics.Stopwatch.GetTimestamp();
        TimelineContentUnit published = compiled.Content.Timelines.SingleOrDefault(content =>
                content.AuthoringId == request.TimelineId) ??
            throw new InvalidDataException($"Timeline '{request.TimelineId}' 不在本次快预览编译的内容里。");
        if (!m_Authored.TryGetValue(published.Identity, out AuthoredTimeline? authored))
        {
            // 片段资源与文档内容已在本次快预览编译时绑定进包，候选只改时间：按正式顺序绑定文档内容再初始化，不重复登记绑定。
            TimelineData source = capture.ReadTimeline(request.TimelineId);
            var authoredClips = source.Tracks.SelectMany(track => track.Clips)
                .ToDictionary(clip => clip.AuthoringId, StringComparer.Ordinal);
            authored = new AuthoredTimeline(source, authoredClips, authoredClips.ToDictionary(item => item.Key,
                item => item.Value.CaptureTimeRange(), StringComparer.Ordinal), Enumerable.Range(0, published.Clips.Count).ToArray());
            m_Authored.Add(published.Identity, authored);
        }
        foreach (var (clipId, clip) in authored.Clips)
            clip.ApplyTimeRange(authored.Captured[clipId]);
        foreach (PreviewQuickClipTime time in request.Clips)
        {
            if (!authored.Clips.TryGetValue(time.ClipId, out Clip? clip))
                throw new InvalidDataException($"Timeline '{request.TimelineId}' 中没有片段 '{time.ClipId}'。");
            if (time.StartRaw < 0 || time.EndRaw <= time.StartRaw || time.ClipInRaw < 0)
                throw new InvalidDataException($"片段 '{time.ClipId}' 的起止或 ClipIn 无效。");
            TimelineClipTimeRange captured = authored.Captured[time.ClipId];
            var range = new TimelineClipTimeRange(OrchestrationTime.FromRaw(time.StartRaw), OrchestrationTime.FromRaw(time.EndRaw),
                captured.EaseIn, captured.EaseOut, time.ClipInRaw is { } clipIn ? OrchestrationTime.FromRaw(clipIn) : captured.ClipIn,
                captured.SourceStart, captured.SourceEnd);
            clip.ApplyTimeRange(in range);
        }
        TimelineData timeline = authored.Timeline;
        timeline.Init();
        var errors = new List<string>();
        if (!timeline.ValidateContent(capture.TimelineContracts, errors))
            throw new InvalidDataException(string.Join("\n", errors));
        var authoring = authored.Clips;
        var ranges = new TimelineClipTimeRange[published.Clips.Count];
        for (int index = 0; index < ranges.Length; index++)
            ranges[index] = authoring[published.Clips[index].AuthoringId].CaptureTimeRange();
        TimelineContentUnit candidate = authored.Candidate ??= published.CreateTimeRangeCandidate(authored.Slots);
        candidate.UpdateTimeRangeCandidate(ranges, timeline.DurationTime, published.SourceRevision, published.Revision);
        long read = System.Diagnostics.Stopwatch.GetTimestamp();
        TimelineStaticRoute route = compiled.Route(input, graphId, identity =>
            identity == candidate.Identity ? candidate : m_Authored.GetValueOrDefault(identity)?.Adopted);
        var graphExecution = (compiled.Content as IQuickPreviewGraphExecution)
            ?.Observe(capture.Identity.Authoring.Entry, candidate, route.End, cancellation).Result;
        PreviewQuickPlan plan = QuickPreviewPlanProjection.Describe(capture, actor, compiled, input, route, instances)
            with { GraphExecution = graphExecution };
        long routed = System.Diagnostics.Stopwatch.GetTimestamp();
        double Ms(long from, long to) => (to - from) * 1000d / System.Diagnostics.Stopwatch.Frequency;
        return new(candidate, route, plan, Ms(started, read), Ms(read, routed));
    }

    public void Adopt(QuickRetime retime)
    {
        AuthoredTimeline authored = m_Authored[retime.Timeline.Identity];
        (authored.Adopted, authored.Candidate) = (retime.Timeline, authored.Adopted);
    }

    public JsonObject PlayerPayload(QuickRetime retime, long cursor)
    {
        JObject routeJson = capture.RoutePayload(retime.Route);
        return new JsonObject
        {
            ["contentIdentity"] = retime.Timeline.Identity,
            ["duration"] = retime.Timeline.Duration.RawValue,
            ["cursor"] = cursor,
            ["ranges"] = new JsonArray(retime.Timeline.Clips.Select(clip => clip.TimeRange).Select(range => (JsonNode)new JsonObject
            {
                ["start"] = range.Start.RawValue, ["end"] = range.End.RawValue,
                ["easeIn"] = range.EaseIn.RawValue, ["easeOut"] = range.EaseOut.RawValue, ["clipIn"] = range.ClipIn.RawValue,
                ["sourceStartBits"] = BitConverter.SingleToInt32Bits(range.SourceStart),
                ["sourceEndBits"] = BitConverter.SingleToInt32Bits(range.SourceEnd),
                ["otherEaseIn"] = range.OtherEaseIn.RawValue, ["otherEaseOut"] = range.OtherEaseOut.RawValue
            }).ToArray()),
            ["route"] = JsonNode.Parse(routeJson.ToString(Newtonsoft.Json.Formatting.None))
        };
    }
}
