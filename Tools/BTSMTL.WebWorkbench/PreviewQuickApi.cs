namespace BTSMTL.WebWorkbench;

public static class PreviewQuickApi
{
    public static QuickPreviewService MapPreviewQuickApi(this WebApplication app, IPreviewQuickAdapter adapter,
        PlayerServices? players = null)
    {
        var quick = new QuickPreviewService(adapter, players);
        RouteGroupBuilder routes = app.MapGroup("/api/preview/quick");
        routes.MapPost("/describe", async (PreviewQuickTarget target, CancellationToken cancellation) =>
            Result(await quick.DescribeQuick(target, cancellation)));
        routes.MapPost("/plans", async (PreviewQuickRequest request, string? lifetime, HttpContext context, CancellationToken cancellation) =>
        {
            int port = context.Connection.LocalPort;
            if (lifetime != "page")
            {
                await Result(await quick.PlanQuick(request, port, cancellation)).ExecuteAsync(context);
                return;
            }
            using var page = CancellationTokenSource.CreateLinkedTokenSource(cancellation, app.Lifetime.ApplicationStopping);
            await quick.PlanPageQuick(request, port, async reply =>
            {
                await Result(reply, "application/x-ndjson").ExecuteAsync(context);
                await context.Response.WriteAsync("\n", page.Token);
                await context.Response.Body.FlushAsync(page.Token);
            }, page.Token);
        });
        routes.MapGet("/plans/{jobId}", async (string jobId, string? stage, CancellationToken cancellation) =>
            Result(await quick.QuickStatus(jobId, stage, cancellation)));
        routes.MapPost("/plans/{jobId}/seek", async (string jobId, PreviewQuickSeekRequest request, CancellationToken cancellation) =>
            Result(await quick.SeekQuick(jobId, request, cancellation)));
        routes.MapPost("/plans/{jobId}/retime", async (string jobId, PreviewQuickRetimeRequest request, CancellationToken cancellation) =>
            Result(await quick.RetimeQuick(jobId, request, cancellation)));
        routes.MapPost("/plans/{jobId}/cancel", async (string jobId, CancellationToken cancellation) =>
            Result(await quick.CancelQuick(jobId, cancellation)));
        return quick;
    }

    static IResult Result<T>(PreviewQuickReply<T> reply, string? contentType = null) => Results.Json(reply, contentType: contentType,
        statusCode: reply.Success ? reply.Pending ? StatusCodes.Status202Accepted : StatusCodes.Status200OK : StatusCodes.Status409Conflict);
}
