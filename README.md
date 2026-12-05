# BTSMTL 图编辑器

**让要改流程和数值的人直接改图。** 比如游戏已经会发金币，策划想把宝箱的奖励从 10 改成 25。开发者把「发金币」做成一个可填数字的节点，策划在浏览器里连线、填数、下载图。游戏读取导出的 JSON，用自己的发奖代码发 25 枚。

项目决定有哪些动作、什么时候执行。图里写这些动作怎么连，参数填多少。

## 先玩一遍宝箱示例

1. 下载仓库并解压，打开 `Tools/BTSMTL.WebWorkbench/Examples/ChestReward`。 [下载 ZIP](https://github.com/nikaakaa/BTSMTL/archive/refs/heads/main.zip)
2. 双击 `play.html`。点「选择规则文件」，选同目录下的 `Authoring/Graphs/chest-reward/graph.json`。
3. 点「打开宝箱」，右上角的金币从 0 变成 10。 [示例目录](Tools/BTSMTL.WebWorkbench/Examples/ChestReward)

## 自己把 10 改成 25

装好 .NET 10 SDK、Node.js 22.12 或更新版本和 PowerShell 7。在仓库根目录运行下面两行。

```powershell
$example = './Tools/BTSMTL.WebWorkbench/Examples/ChestReward'
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -Workspace "$example/Authoring" -NodeCatalog "$example/node-catalog.json"
```

1. 打开编辑器，双击左侧的「宝箱奖励」。 [打开编辑器](http://127.0.0.1:5367/)
2. 点「发金币」节点，把「金币数量」改成 25。点「保存」，再点「下载数据」。
3. 解压下载的 ZIP。在游戏网页选 ZIP 里的 `graph.json`，再开一次宝箱。这次会拿到 25 枚。

![在图上选择发金币节点，右侧的金币数量是 25](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/editor.png)

## 接进自己的项目

1. 在 `node-catalog.json` 写下项目提供的动作和条件，以及作者能填写的参数。 [宝箱的节点目录](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/node-catalog.json)
2. 用 `-NodeCatalog` 打开这份目录，用 `-Workspace` 指定要保存图的文件夹。作者就可以在网页上用这些节点编排。
3. 项目读取导出的 `graph.json`，按节点类型、连线和参数调用已有代码。宝箱示例就是用一张图决定开箱后给多少金币。 [读图和发奖代码](Tools/BTSMTL.WebWorkbench/Examples/ChestReward/play.html)

[编辑器参考](Tools/BTSMTL.WebWorkbench/README.md) · [Unity 与运行时开发](https://github.com/nikaakaa/BTSMTL/blob/main/DEVELOPMENT.md) · [MIT 许可证](LICENSE)
