# BTSMTL 独立网页工作台

这个源码包包含图、共享子图、Timeline 和变量的浏览器编辑器、Float32 预览运行时和可编辑示例。项目可用一份 `node-catalog.json` 声明节点、项目值类型、独立参数与引用候选。编辑器保存正式图 JSON，项目按自己的业务和调度使用它。构建输入来自 `SOURCE_REVISION` 标出的提交。许可见 [LICENSE](LICENSE)。

安装 .NET 10 SDK、Node.js 22.12 或更新版本与 PowerShell 7。将 ZIP 解压到新目录，在该目录运行以下命令。

```powershell
$exampleLibrary = './Tools/BTSMTL.WebWorkbench/Examples/AnimationLibrary/library.json'
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -AnimationLibrary $exampleLibrary
```

启动脚本按随包提供的 npm 和 NuGet 锁文件还原依赖。再次启动时可沿用同一组锁定的网页依赖。脚本构建当前源码后启动服务。

打开「共享子图调用示例」，在「图入口」切换 `start` 和 `alternate`。快速预览的比较输出分别为 `true` 和 `false`。 [打开图示例](http://127.0.0.1:5367/?document=Graphs%2Fexample-shared-calls&mode=quick&panel=graph)

打开「片段时间示例」，把游标放在 `1.00` 秒。选中片段，在检查器的「更换节点图」选「片段备用图」。原来的比较结果为 `true`，换图后显示 `false`。点「保存」，重新打开文档并回到 `1.00` 秒核对结果。保存会写入当前作者工作区。 [打开 Timeline 示例](http://127.0.0.1:5367/?document=Timelines%2Fexample-timeline&mode=quick&panel=timeline)

打开「示例摆臂」，浏览器会绘制随包的 GLB 动画在 0.5 秒的姿势。可以从检查器播放或定位到其他时刻。 [打开摆臂示例](http://127.0.0.1:5367/?resource=example-arm-swing&time=0.5)

在终端按 `Ctrl+C` 停止服务。要试用项目自己的节点，用示例 `node-catalog.json` 启动空工作区。从「新建图」开始，按名称添加节点、连线和填参数，再用「下载数据」取回图和引用文件。解压后的 `graph.json` 可直接交给示例程序读出节点、参数和连线。 [自有节点示例](Tools/BTSMTL.WebWorkbench/README.md#使用项目自己的节点) · [作者操作](Tools/BTSMTL.WebWorkbench/README.md#从空工作区开始) · [.NET 宿主](Tools/BTSMTL.WebWorkbench/README.md#接入-net-宿主) · [接口说明](Tools/BTSMTL.WebWorkbench/API.md)
