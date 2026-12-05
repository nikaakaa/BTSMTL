# BTSMTL 图编辑器

在浏览器里把项目自己的节点连成图，填好参数，下载 JSON。项目读取这份数据，用自己的代码执行。

## 打开工单示例

安装 .NET 10 SDK、Node.js 22.12 或更新版本、PowerShell 7。在仓库或源码包根目录运行。

```powershell
$example = './Tools/BTSMTL.WebWorkbench/Examples/TicketRouting'
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -Workspace "$example/Authoring" -NodeCatalog "$example/node-catalog.json"
```

打开工作台，双击「售后工单分派」。打开「分派工单」节点，把目标队列改成「工程支持」。保存并点「下载数据」，再用示例里的 Python 程序读取 ZIP，就能看到工单分派到 `technical-support`。 [打开工作台](http://127.0.0.1:5367/) · [运行示例程序](Tools/BTSMTL.WebWorkbench/Examples/TicketRouting/README.md)

## 接自己的项目

参考示例写一份 `node-catalog.json`，用 `-NodeCatalog` 打开它。用 `-Workspace` 指定项目存放图的目录。作者保存和下载图后，业务代码读取 `graph.json`，按节点 `type`、`parameters` 和 `outConnections` 使用数据。 [节点定义说明](Tools/BTSMTL.WebWorkbench/README.md#使用项目自己的节点)

[编辑器和预览参考](Tools/BTSMTL.WebWorkbench/README.md) · [MIT 许可](LICENSE)
