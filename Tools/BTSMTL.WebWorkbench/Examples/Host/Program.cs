using System.Text.Json;
using BTSMTL.WebWorkbench;

if (args is ["--read-graph", string file])
{
    using FileStream source = File.OpenRead(file);
    using JsonDocument graph = JsonDocument.Parse(source);
    JsonElement root = graph.RootElement;
    var nodes = root.GetProperty("allNodes").EnumerateArray().Select(node => new
    {
        id = node.GetProperty("UID").GetString(),
        type = node.GetProperty("type").GetString(),
        inputs = node.GetProperty("_inputPortValues"),
        parameters = node.TryGetProperty("parameters", out var settings) ? (JsonElement?)settings : null,
        sharedGraph = node.TryGetProperty("m_Subgraph", out var target) ? target.GetString() : null,
        connections = node.GetProperty("outConnections").EnumerateArray().Select(edge => new
        {
            fromPort = edge.GetProperty("sourcePortID").GetString(),
            toNode = edge.GetProperty("targetNode").GetString(),
            toPort = edge.GetProperty("targetPortID").GetString()
        })
    });
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        name = root.GetProperty("name").GetString(),
        identity = root.GetProperty("AuthoringId").GetString(),
        nodes
    }, new JsonSerializerOptions { WriteIndented = true }));
    return;
}

var app = WorkbenchApplication.Create(args, builder =>
    builder.Services.AddSingleton(new ExampleProject("工作台接入示例")));
string workspace = app.Configuration["Workspace"] ?? throw new ArgumentException("请指定 --Workspace 作者工作区。");
app.MapStandaloneWorkbench(workspace);
app.MapGet("/api/example-host", (ExampleProject project) => project);
app.Run();

sealed record ExampleProject(string Name);
