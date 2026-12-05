using Microsoft.AspNetCore.Builder;

namespace BTSMTL.WebWorkbench;

public static class StandaloneWorkbench
{
    public static void MapStandaloneWorkbench(this WebApplication app, string workspace)
    {
        string? nodeCatalog = app.Configuration["NodeCatalog"];
        string workspacePath = Directory.CreateDirectory(workspace).FullName;
        var authoring = new StandaloneAuthoring(workspacePath, nodeCatalog);
        app.MapAuthoringApi(authoring.Documents, projectTools: false, documentCreation: true, sharedGraphReferrers: true, downloadData: true);
        app.MapGet("/api/authoring/documents/download", (string documentPath, string revision, CancellationToken cancellation) =>
            StandaloneDataDownload.Download(authoring.Documents, documentPath, revision, cancellation));
        app.MapAuthoringReferrersApi(authoring.Referrers);
        app.MapAuthoringCreationApi(authoring.CreationOptions, authoring.Create);
        app.MapAuthoringMacroInterfaceApi(authoring.Documents, StandaloneAuthoring.MacroInterfaces);
        app.MapAuthoringEditorApi(authoring.Document, authoring.Types, authoring.Type, authoring.Fields, authoring.Ports,
            authoring.Configuration, authoring.Elements);
        var preview = new StandalonePreview(authoring.Documents, startsInEditor: nodeCatalog is not null);
        app.MapPreviewApi(preview);
        app.MapPreviewQuickApi(preview);
        app.MapPreviewImageApi(null);
    }
}
