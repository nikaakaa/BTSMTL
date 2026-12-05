# BTSMTL 通用图编辑器

BTSMTL 让游戏和应用团队在网页上编辑自己的流程，再把流程保存成项目可以读取的文件。

项目往往已经写好了判断和动作。反复要调整的是它们怎么组合，哪一步先做，什么条件下换一条路，每一步用什么数值。BTSMTL 把这部分放进图里，让负责设计流程的人直接修改，项目拿到新数据后就能按自己的方式使用。

开发者提供可用的动作和判断。内容作者在网页把它们接起来，填好选项和数值，保存并下载。项目读取图文件，调用已有代码。图放在哪里、哪段程序读取它、什么时候继续下一步，都由接入的项目决定。

[快速启动](#快速启动) · [接入项目](#接入项目) · [示例与性能测试](#示例与性能测试)

![BTSMTL 编辑器。左边是项目里的图，中间把「打开宝箱」连到「发金币」，右边可改金币数量](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/editor.png)

## 快速启动

下载或克隆仓库，准备 .NET 10 SDK、Node.js 22.12 或更新版本和 PowerShell 7。在仓库根目录运行。 [下载源码 ZIP](https://github.com/nikaakaa/BTSMTL/archive/refs/heads/main.zip)

```powershell
$example = './Tools/BTSMTL.WebWorkbench/Examples/ChestReward'
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -Workspace "$example/UnityProject/Assets/StreamingAssets/Authoring" -NodeCatalog "$example/node-catalog.json"
```

打开编辑器，双击左侧的「宝箱奖励」。点画布上的「发金币」，就可以改右侧的数量。点「保存」和「下载数据」，会得到一个包含 `graph.json` 的 ZIP。 [打开本机编辑器](http://127.0.0.1:5367/)

## 接入项目

1. **告诉编辑器，项目已经会做哪些事。** 例如「发金币」和「播放声音」，以及哪些数字或选项可以改。把这份清单写进 `node-catalog.json`。 [示例清单](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/node-catalog.json)
2. **在网页上安排这些事。** 启动时用 `-NodeCatalog` 指定这份清单，用 `-Workspace` 指定存图的文件夹。把步骤接好，填好数字或选项，再下载。
3. **让项目读取保存的图。** 下载的 ZIP 里有一个文本文件 `graph.json`，记着图里的步骤、连线和你填的内容。项目读取它，在需要的时候调用自己的代码。 [读取示例](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/play.html)

## 示例与性能测试

- **Unity 宝箱。** 用 Unity Hub 打开独立示例工程。在编辑器里改金币数量，下载图，再让 Unity 场景读取这份文件。 [Unity 工程与完整演示](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/README.md)
- **Unity 接入与压力测试。** 后续用一个独立的普通 Unity 项目展示接入和负载，随项目提供测试场景、运行方式、工况和实测结果。

[编辑器参考](Tools/BTSMTL.WebWorkbench/README.md) · [Unity 与运行时开发](https://github.com/nikaakaa/BTSMTL/blob/main/DEVELOPMENT.md) · [MIT 许可证](LICENSE)
