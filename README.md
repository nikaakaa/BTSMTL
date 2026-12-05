# BTSMTL 图编辑器

BTSMTL 是个在浏览器里画流程的工具。拿售后工单举例，把「取得工单」连到「分派工单」，再选一个队列。编辑器把这些步骤、连线和选项导出成 JSON，你的程序读了这份文件，就知道该把工单派给谁。

![工单分派示例，左边是三步流程，右边选中了工程支持](Tools/BTSMTL.WebWorkbench/Examples/TicketRouting/editor.png)

## 试试这张图

装好 .NET 10 SDK、Node.js 22.12 或更新版本和 PowerShell 7。拿到源码后，在仓库根目录用 PowerShell 运行下面两行。 [下载源码](https://github.com/nikaakaa/BTSMTL/archive/refs/heads/main.zip)

```powershell
$example = './Tools/BTSMTL.WebWorkbench/Examples/TicketRouting'
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -Workspace "$example/Authoring" -NodeCatalog "$example/node-catalog.json"
```

1. 打开本机编辑器，双击左侧的「售后工单分派」。 [打开编辑器](http://127.0.0.1:5367/)
2. 点击图上的「分派工单」，把右侧队列改成「工程支持」。点「保存」，再点「下载数据」。
3. 用示例程序读下载的 ZIP。结果里的 `assignedQueue` 会是 `technical-support`，也就是你刚选的「工程支持」。 [运行示例程序](Tools/BTSMTL.WebWorkbench/Examples/TicketRouting/README.md)

## 换成自己的流程

复制示例的节点目录，把「取得工单」这类步骤换成你项目里的步骤，并写出作者可以填的参数。启动时把 `-NodeCatalog` 指向这份文件，把 `-Workspace` 指向你存图的目录。接下来让你的程序读取导出的 JSON。 [节点目录](Tools/BTSMTL.WebWorkbench/Examples/TicketRouting/node-catalog.json) · [读图代码](Tools/BTSMTL.WebWorkbench/Examples/TicketRouting/route.py)

[编辑器参考](Tools/BTSMTL.WebWorkbench/README.md) · [Unity 与运行时开发](https://github.com/nikaakaa/BTSMTL/blob/main/DEVELOPMENT.md) · [MIT 许可证](LICENSE)
