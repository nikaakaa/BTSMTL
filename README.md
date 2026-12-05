# BTSMTL 图编辑器

BTSMTL 是个网页工具，用来安排你的游戏或应用「遇到什么情况，接下来做什么」。比如玩家一打开宝箱，游戏就给他金币。

在网页里把「打开宝箱」接到「发金币」，填上 25，再保存成文件。游戏读取这个文件，用自己已有的发奖功能给玩家 25 枚金币。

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

1. **告诉编辑器，项目已经会做哪些事。** 例如「发金币」和「播放声音」，以及哪些数字或选项可以改。把这份清单写进 `node-catalog.json`。 [示例清单](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/node-catalog.json)
2. **在网页上安排这些事。** 启动时用 `-NodeCatalog` 指定这份清单，用 `-Workspace` 指定存图的文件夹。把步骤接好，填好数字或选项，再下载。
3. **让项目读取保存的图。** 下载的 ZIP 里有一个文本文件 `graph.json`，记着图里的步骤、连线和你填的内容。项目读取它，在需要的时候调用自己的代码。 [读取示例](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/play.html)

## 可运行示例

仓库里有一个可以双击打开的宝箱游戏。加载随包附的图，开箱得到 10 枚金币。把图里的奖励改成 25、下载并给游戏重新加载，开箱就会发 25 枚。 [试玩和修改步骤](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/README.md)

[编辑器参考](Tools/BTSMTL.WebWorkbench/README.md) · [Unity 与运行时开发](https://github.com/nikaakaa/BTSMTL/blob/main/DEVELOPMENT.md) · [MIT 许可证](LICENSE)
