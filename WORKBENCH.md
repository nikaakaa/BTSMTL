# BTSMTL 独立网页工作台

这个源码包包含图、共享子图、Timeline 和变量的浏览器编辑器、Float32 预览运行时和可编辑示例。构建输入来自 `SOURCE_REVISION` 标出的提交。许可见 [LICENSE](LICENSE)。

安装 .NET 10 SDK、Node.js 22.12 或更新版本与 PowerShell 7。在解压目录运行以下命令。

```powershell
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1
```

启动脚本按随包提供的 npm 和 NuGet 锁文件还原依赖，构建完成后启动服务。

在浏览器打开 [本地工作台](http://127.0.0.1:5367)。在 Project 中双击「共享子图调用示例」并打开快速预览。在工具栏切换 `start` 与 `alternate`，比较输出分别为 `true` 和 `false`。新建文档与参数接口的操作见[工作台说明](Tools/BTSMTL.WebWorkbench/README.md)，在自己的 .NET 宿主复用编辑和预览见[宿主示例](Tools/BTSMTL.WebWorkbench/README.md#接入-net-宿主)，接入项目合同见[接口说明](Tools/BTSMTL.WebWorkbench/API.md)，网页扩展可先运行[文档信息面板](Tools/BTSMTL.WebWorkbench/README.md#接入网页扩展)。

想看真实的 3D 素材播放，可以用同包的原始 GLB 按[播放动画素材](Tools/BTSMTL.WebWorkbench/README.md#播放动画素材)启动。
