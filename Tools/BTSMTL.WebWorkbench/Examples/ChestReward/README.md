# 宝箱奖励示例

这是一个读取图文件的小游戏。点「打开宝箱」后，游戏沿着图上的连线找到「发金币」，再按文件里的数量发奖。

## 试玩

1. 下载并解压仓库。打开 `Tools/BTSMTL.WebWorkbench/Examples/ChestReward` 目录。 [下载源码 ZIP](https://github.com/nikaakaa/BTSMTL/archive/refs/heads/main.zip)
2. 双击 `play.html`。点「选择规则文件」，选同目录下的 `Authoring/Graphs/chest-reward/graph.json`。
3. 点「打开宝箱」，右上角显示 10 枚金币。

通过网址打开示例时，网页会先读取随示例提供的图。打开页面后可以直接开箱。

## 修改奖励

1. 按首页的快速启动打开编辑器，在左侧双击「宝箱奖励」。 [快速启动](../../../../README.md#快速启动)
2. 点图上的「发金币」，把「金币数量」改成 25。点「保存」和「下载数据」。
3. 解压下载的 ZIP，在原来的游戏网页选择 ZIP 里的 `graph.json`。再点「打开宝箱」，右上角会显示 25 枚。

![重新加载修改后的图，玩家开箱得到 25 枚金币](game.png)

`node-catalog.json` 定义编辑器里的「发金币」节点，`graph.json` 保存连线和数量，`play.html` 是读取数据并发金币的游戏程序。
