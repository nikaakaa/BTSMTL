# 开宝箱，拿金币

1. 双击打开同目录的 `play.html`。
2. 点「选择规则文件」，选 `Authoring/Graphs/chest-reward/graph.json`。
3. 点「打开宝箱」，右上角的金币从 0 变成 10。

在编辑器把「发金币」的数量改成 25。保存并下载数据，解压后在同一个网页重新选 ZIP 里的 `graph.json`，再开一次宝箱。这次会拿到 25 枚。 [怎么启动编辑器](../../../../README.md)

![打开宝箱后，玩家金币变成 25](game.png)

`node-catalog.json` 定义编辑器里的「发金币」节点，`graph.json` 保存连线和数量，`play.html` 根据加载的图给玩家发金币。
