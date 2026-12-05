# BTSMTL · 网页流程图编辑器

**拖节点、连线、填参数，把项目的流程导出为 JSON。**

项目提供可以用的动作和条件。策划或内容作者在浏览器里安排它们的顺序和参数。游戏、应用或服务读取导出的图，用自己的代码执行。

[快速启动](#快速启动) · [接入项目](#接入项目) · [可运行示例](#可运行示例)

![BTSMTL 编辑器。左边是项目里的图，中间把「打开宝箱」连到「发金币」，右边可改金币数量](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/editor.png)

## 快速启动

下载或克隆仓库，准备 .NET 10 SDK、Node.js 22.12 或更新版本和 PowerShell 7。在仓库根目录运行。 [下载源码 ZIP](https://github.com/nikaakaa/BTSMTL/archive/refs/heads/main.zip)

```powershell
$example = './Tools/BTSMTL.WebWorkbench/Examples/ChestReward'
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -Workspace "$example/Authoring" -NodeCatalog "$example/node-catalog.json"
```

打开编辑器，双击左侧的「宝箱奖励」。点画布上的「发金币」，就可以改右侧的数量。点「保存」和「下载数据」，会得到一个包含 `graph.json` 的 ZIP。 [打开本机编辑器](http://127.0.0.1:5367/)

## 接入项目

1. **给编辑器节点定义。** 在 `node-catalog.json` 写下项目提供的动作和条件，以及可以填的参数、可以连的端口。 [节点定义示例](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/node-catalog.json)
2. **给作者一个图目录。** 启动时把 `-NodeCatalog` 指向节点定义，把 `-Workspace` 指向存图的目录。作者用项目的节点画流程，再下载数据。
3. **在项目里读图。** 读取 `graph.json` 的节点类型、连线和参数，交给项目已有的业务代码。 [读取示例](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/play.html)

## 可运行示例

仓库里有一个可以双击打开的宝箱游戏。加载随包附的图，开箱得到 10 枚金币。把图里的奖励改成 25、下载并给游戏重新加载，开箱就会发 25 枚。 [试玩和修改步骤](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/README.md)

[编辑器参考](Tools/BTSMTL.WebWorkbench/README.md) · [Unity 与运行时开发](https://github.com/nikaakaa/BTSMTL/blob/main/DEVELOPMENT.md) · [MIT 许可证](LICENSE)
