using Microsoft.AspNetCore.Builder;

namespace BTSMTL.WebWorkbench;

public static class StandaloneWorkbench
{
    public static void MapStandaloneWorkbench(this WebApplication app, string workspace)
    {
        var authoring = new StandaloneAuthoring(Path.GetFullPath(workspace));
        app.MapAuthoringApi(authoring.Documents, projectTools: false, documentCreation: true, sharedGraphReferrers: true);
        app.MapAuthoringReferrersApi(authoring.Referrers);
        app.MapAuthoringCreationApi(authoring.CreationOptions, authoring.Create);
        app.MapAuthoringMacroInterfaceApi(authoring.Documents, StandaloneAuthoring.MacroInterfaces);
        app.MapAuthoringEditorApi(authoring.Document, authoring.Types, authoring.Type, authoring.Fields, authoring.Ports,
            authoring.Configuration, authoring.Elements);
        var preview = new StandalonePreview(authoring.Documents);
        app.MapPreviewApi(preview);
        app.MapPreviewQuickApi(preview);
        app.MapPreviewImageApi(null);
    }
}
