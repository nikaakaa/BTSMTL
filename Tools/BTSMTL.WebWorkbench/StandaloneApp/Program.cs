using BTSMTL.WebWorkbench;

var app = WorkbenchApplication.Create(args);
string workspace = app.Configuration["Workspace"] ?? throw new ArgumentException("请指定 --Workspace 作者工作区。");
app.MapStandaloneWorkbench(workspace);
app.Run();
