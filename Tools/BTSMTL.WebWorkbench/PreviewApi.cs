namespace BTSMTL.WebWorkbench;

public interface IPreviewHost<out TSourceCatalog, out TInputCatalog>
{
    Task<PreviewHostDescription> Describe(CancellationToken cancellation);
    TSourceCatalog Sources();
    TInputCatalog Inputs(string target, string revision);
}

public static class PreviewApi
{
    public static void MapPreviewApi(this WebApplication app) =>
        app.MapGet("/api/preview/host", () => new { Available = false, Description = (PreviewHostDescription?)null });

    public static void MapPreviewApi<TSourceCatalog, TInputCatalog>(this WebApplication app,
        IPreviewHost<TSourceCatalog, TInputCatalog> host, PlayerServices? players = null, IPreviewArchive? archive = null)
    {
        IPreviewArchive? registeredArchive = players == null ? null : archive;
        if (registeredArchive != null)
            app.MapPreviewArchiveApi(registeredArchive);
        RouteGroupBuilder routes = app.MapGroup("/api/preview");
        routes.MapGet("/host", async (CancellationToken cancellation) =>
        {
            PreviewHostDescription description = await host.Describe(cancellation);
            string? reason = players == null ? PreviewPlayerAvailability.MissingAdapterReason : players.Jobs.UnavailableReason;
            return new { Available = true, Description = description with
            {
                Player = new(reason == null, reason),
                ArchiveAvailable = registeredArchive != null,
                Modes = reason == null ? description.Modes : description.Modes.Select(mode => mode.CreatesRun && mode.Available
                    ? mode with { Available = false, Reason = reason } : mode).ToArray()
            } };
        });
        routes.MapGet("/sources", host.Sources);
        routes.MapGet("/inputs", (string scene, string revision) => host.Inputs(scene, revision));
    }

}
