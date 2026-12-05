# 宝箱奖励示例

这是一个可独立打开的 Unity 工程。Unity 读取宝箱规则，沿图上的连线找到「发金币」，按文件里的数量发奖。 [Unity 工程目录](UnityProject)

## 在 Unity 里试玩

1. 在 Unity Hub 里添加本页同目录的 `UnityProject`，用 Unity `6000.0.62f1` 打开。
2. 打开 `Assets/Scenes/ChestReward.unity`，点 Play。
3. 在 Game 窗口按空格开箱，金币显示为 `Coins 10`。按 `R` 重新读图并关上宝箱。

## 把编辑器的图交给 Unity

1. 将 `UnityProject/Assets/StreamingAssets/Authoring` 复制到一个新的作者目录。按仓库首页启动编辑器，把 `-Workspace` 指向这个新目录。 [启动命令](../../../../README.md#快速启动)
2. 打开「宝箱奖励」，把「发金币」的数量改成 25，点「保存」，再点「下载数据」。
3. 解压 ZIP，把其中的 `Graphs/chest-reward/graph.json` 交给 Unity，替换 `UnityProject/Assets/StreamingAssets/Authoring/Graphs/chest-reward/graph.json`。
4. 回到 Unity 的 Game 窗口，按 `R` 读入文件，再按空格开箱。金币显示为 `Coins 25`。

![Unity Play Mode 读取网页编辑器导出的图后，开箱得到 25 枚金币](unity-game.png)

`node-catalog.json` 定义编辑器里的「发金币」节点。`graph.json` 保存连线和数量。Unity 的 `ChestRewardDemo` 在开箱时发奖，在按 `R` 时采用新图。 [Unity 读图代码](UnityProject/Assets/Scripts/ChestRewardGraph.cs)

## 网页试玩

双击 `play.html`，点「选择规则文件」，选择 Unity 工程里同一份 `graph.json`，再点「打开宝箱」。通过网页服务器打开时，页面会自动读取随示例提供的图。 [示例图](UnityProject/Assets/StreamingAssets/Authoring/Graphs/chest-reward/graph.json)
