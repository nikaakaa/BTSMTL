using BTSMTL.WebWorkbench;

var app = WorkbenchApplication.Create(args, builder =>
    builder.Services.AddSingleton(new ExampleProject("工作台接入示例")));
string workspace = app.Configuration["Workspace"] ?? throw new ArgumentException("请指定 --Workspace 作者工作区。");
app.MapStandaloneWorkbench(workspace);
app.MapGet("/api/example-host", (ExampleProject project) => project);
app.Run();

sealed record ExampleProject(string Name);
