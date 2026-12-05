# BTSMTL 网页工作台

独立工作台在浏览器中编辑 BTSMTL 图、共享子图、Timeline 和变量声明。项目可以提供一份节点定义，让作者用项目自己的名称、流程端口和参数编排，再下载原始数据。内置 Float32 预览支持内置节点与 Timeline 片段。业务节点的行为与调度由项目代码持有。需要接入项目的 FSM、资源、发布和 Player 时，可挂载相应适配。 [接口说明](API.md)

## 独立源码包

在开发仓库中可按提交导出独立版源码。Git 读取指定提交，.NET SDK 从该提交的 Standalone 工程确认启动项目并求出项目引用和编译输入。导出包含网页、文档、示例、许可、依赖锁文件和 `SOURCE_REVISION`。导出将 Git 文本统一为 LF，ZIP 条目使用固定时间。解包后，MSBuild 将 `SOURCE_REVISION` 写入程序集元数据。重新启动同一版本时可沿用未过期的程序集，源码包修订变化时由 MSBuild 重新编译。

```powershell
./Tools/BTSMTL.WebWorkbench/ExportSource.ps1 -OutputPath ./.codex/tmp/BTSMTL-WebWorkbench-Source.zip
```

`-Revision` 可选择提交或标签，默认使用 `HEAD`。解压后按包内 README 启动即可。

## 环境

- .NET 10 SDK，包含运行独立工作台所需的 ASP.NET Core 运行时。
- Node.js 22.12 或更高版本（附带 npm）。网页构建和 DependencyGuard 使用 `web/package-lock.json` 锁定的依赖。
- PowerShell 7，用于运行下方启动脚本。

## 启动

使用可运行包时，安装 ASP.NET Core Runtime 10，解压并在包根目录启动。运行包已包含网页和服务程序集。

```text
dotnet BTSMTL.WebWorkbench.StandaloneApp.dll --Workspace ./Examples/TicketRouting/Authoring --NodeCatalog ./Examples/TicketRouting/node-catalog.json --urls http://127.0.0.1:5367
```

打开本机工作台后，双击「售后工单分派」。将 `--Workspace` 和 `--NodeCatalog` 指向自己的项目即可使用同一入口。 [本机工作台](http://127.0.0.1:5367/) · [工单示例](Examples/TicketRouting/README.md)

在仓库根目录运行以下命令。

```powershell
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1
```

首次启动用 `npm ci` 安装锁定的网页依赖，包含 TypeScript 和 Vite 等构建工具。网页构建成功后才记录本次安装可复用。如果 npm 跳过了当前平台需要的工具依赖，构建会给出原错误，下次启动重新还原。依赖声明、锁文件、Node.js 和 npm 版本、实际生效的 npm 安装配置及已安装清单都一致时，后续构建沿用这次安装。

每次启动都检查 TypeScript 并构建当前网页，随后 .NET 按随包的 `packages.lock.json` 锁定还原并编译。依赖声明与锁文件不一致时，还原会报错并停止启动。全部成功后服务监听本机端口。浏览器打开 [本地工作台](http://127.0.0.1:5367)，终端中按 `Ctrl+C` 停止。`-Port` 指定端口，`-AnimationLibrary` 传入正式网页动画清单。传给 `-Workspace` 和 `-AnimationLibrary` 的相对路径以调用脚本时的 PowerShell 当前目录为准。

需要同时打开多个工作台时，为每次启动分别传入 `-Workspace` 和不同的 `-Port`。启动过程按次使用 `.codex/tmp/web-workbench/` 下的共享构建目录，每个服务从自己的会话目录加载 Host 和网页。终端关闭时回收该次会话产物。

默认工作区是 [Examples](Examples)。保存会写回这里的 JSON。需要保留原样时，把 `Examples` 复制到自己的目录，再用 `-Workspace <路径>` 打开副本。工作区文档由 `Graphs/<目录>/graph.json`、`Timelines/<目录>/timeline.json` 和 `Variables/<目录>/variables.json` 发现。保存时若提示作者事务尚未完成，处理消息中指出的文件错误后重开文档。工作台会先完成已开始的保存，再读出结果。宿主刷新文档快照时检查该文档的文件清单和文件戳，读取新增或变化的文件，并复用其余文件的文本。

刷新或关闭浏览器页面前，正在输入的字段会先提交到本页草稿。浏览器提示有未保存的修改时，选择留在页面可继续预览，再点「保存」。

切回已打开的文档时，工作台当次读取磁盘修订。没有草稿时随即采用这次读取的内容和修订，可以继续编辑和保存。如果已有草稿且磁盘修订已变化，工作台保留草稿并显示「外部已修改」。沿用草稿的旧修订保存时，宿主会返回冲突，保留磁盘上的新版本。

1. 在 Project 中双击「条件分支示例」，启用「快速预览」。图入口 `start` 会得到 `比较数值.Value = true`，`alternate` 会得到 `备用比较.Value = false`。在工具栏「图入口」选择要执行的入口。点击结果会定位到对应节点。选择 `start`，将「比较数值」的输入 `a` 改为 `0`。草稿结果会变为 `false`，保存重开后仍可复现。
2. 双击「片段时间示例」，启用「快速预览」，将游标放在 `1.00` 秒。默认片段图将 `2 > 1` 写入黑板的「分支结果」，再读取此变量作为分支条件。「图执行结果」会显示 `比较数值.Value = true` 和 `读取分支结果.值 = true`。
3. 点击 `读取分支结果.值` 打开读取节点。在检查器的「变量」中选「对照结果」。同一时刻，比较仍为 `true`，读取结果变为 `false`。点「保存」，重新打开文档并定位到 `1.00` 秒，核对保存后的引用和结果。
4. 要替换整个片段图，选中时间轴片段，在检查器的「更换节点图」选择「片段备用图」。备用图计算 `2 < 1`，会显示 `比较数值.Value = false`。预览时长仍为 `1.50` 秒。
5. 在同一示例把游标移到 `0.30` 秒。`0.25` 秒的标记执行「默认标记图」，显示 `比较标记值.Value = true`。选中标记，在检查器的「更换触发图」选择「备用标记图」。结果变为 `false`，保存重开后回到 `0.30` 秒仍可复现。

独立快预览跟随非循环 Timeline 的实际时长。要试较长的片段，选中示例片段，先将检查器里的终点改为 13 秒，再将起点改为 12 秒。把预览时间设为 12.25 秒，可以读取此处的片段图输出。保存后重新打开，在同一时刻可再次查看。缩短 Timeline 后，游标超出新范围时会移到新的终点。

片段和标记仍引用旧图时，保存会拒绝删除旧图，并指出引用位置。先把引用换成本文档内同类的图，再把改绑和删除一起保存。
6. 双击「共享子图调用示例」，打开快速预览。入口 `start` 以 `2` 调用「比较数值子图」，内部「比较是否大于 1」输出 `true`。切换到 `alternate` 时，调用传入 `0`，输出 `false`。回到 `start`，点击输出进入共享子图，把比较节点的 `b` 改为 `3`，原调用会重新计算为 `false`。保存子图后重开调用方即可复现。
7. 要验证跨窗口更新，把「共享子图调用示例」和「比较数值子图」分别打开在两个标签页。保持调用方的 `start` 预览开启，在子图页将 `b` 从 `1` 改为 `3` 并保存。调用方会自动显示 `false`，「详情」会列出新采用的子图保存修订。预览跟踪实际采用的图和变量声明。

独立模式支持核心流程和数值节点、普通图入口预览、树轨、片段与标记图引用、图作用域变量读写和 Timeline 图执行。片段和标记的目标图存于所属 Timeline 文档的 `graphs/`。引用选择器显示每张图所用的轨道和时刻或片段区间，可按这些信息搜索同名图。图被多处使用时，候选会列出所有对应位置。图执行使用当前作者快照、传递调用的共享子图及各自的变量声明，详情显示本次采用的修订。游标显示该端口截至当前时刻的最近一次输出变化及其秒数。片段图需要 `Root`、`OnEnable`、`OnDisable` 和 `OnDestroy` 四个入口，标记图使用 `OnEnable`。若图执行失败，结果栏显示编译或运行原因，路线仍按当前 Timeline 显示。项目宿主负责项目资源引用、编译发布、项目运行输入和角色画面。

组合项目宿主时，`MapAuthoringApi(documents, resources)` 挂载文档、目录、变量、引用替换和资源查询，另以 `MapAuthoringApi(contracts)`、`MapPublicationApi(publication)` 与 `MapPreviewInputApi(inputs)` 挂载合同、发布和输入操作。`MapPlayerApi(adapter, options)` 创建播放器队列、常驻池、Live、内容刷新和代码更新服务，返回 `Jobs/Live/Refreshes` 供组合。配方、启动参数、输入与原生位置由项目适配解释。`MapPreviewQuickApi(adapter, players?)` 装配快速路线服务。`MapPreviewApi(host, players?, archive?)` 挂载来源与输入查询。传入播放器服务和 `IPreviewArchive` 时，它同时开放档案读取。

用工具栏「运行」或带 `run` 和 `frame` 的链接可回看已封存帧。即使当前机器未安装 Player，Host 仍能从原档案呈现画面、路线和录制回执。复用档案时，回执列出原录制作业。点「退出回看」回到进入档案前的预览方式。新录制、实时画面和代码更新需要已发布的 Player。项目宿主返回保存和编译回执后，工具栏显示编译与运行采用结果。仅保存并编译时显示「运行待应用」。

提交「新建运行」后，「运行」菜单、Timeline、画面和场景检查器共用提交状态。回执未读完时，点「确认录制提交」使用原请求查明受理结果。即使已经收到 HTTP 200，也会保留原作业 ID，直到回执读取完成。带未确认提交的页面重开后，工作台恢复该请求并打开受理的作业。

打开多个文档时，保存提交新建、修改和删除的文档。已打开文档的修订仍参与冲突检查。当其它已打开文档的修订变化时，工作台重读这些文档。采用外部修订会清空涉及该文档的撤销与重做记录。有本地草稿时，工作台显示「外部已修改」，保留草稿和原保存修订。撤销该文档的全部本地改动后，工作台采用外部保存的版本。

另一窗口删除文档后，工作台会关闭没有本地草稿的文档，并将它从 Project 和后续保存的修订检查中移除。仍有草稿时显示「外部已删除」，可以切回该文档查看保留的草稿。放弃该文档的草稿后，工作台关闭它，可以继续保存其它修改。

只编译已保存的当前文档时，宿主按提交的修订读取原文。文档已经写盘、编译拒绝时，工具栏显示「已保存 · 编译未通过」。控制台提供原拒绝原因或编译诊断，可以基于已保存修订继续编辑和重试。编译已完成而当前文档无法应用到 Player 时，工具栏显示「运行不可用」。

### 播放动画素材

源码包带有原创的「示例摆臂」。从解压目录用随包的清单启动工作台。

```powershell
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1 -AnimationLibrary ./Tools/BTSMTL.WebWorkbench/Examples/AnimationLibrary/library.json
```

在 Project 的「资源」下打开「动画」，选择「示例摆臂」。检查器可以播放，也可输入秒数。打开同一个素材的 [0.5 秒地址](http://127.0.0.1:5367/?resource=example-arm-swing&time=0.5) 会直接绘制该时刻。项目的可填动画引用由宿主目录提供。

Project 首屏从工作区文档目录和已配置的动画清单展示内容。重新导出后，打开「Project 更多操作」中的「刷新资源目录」，工作台会重读已使用的资源目录和动画清单。只更新说明或引用信息且实际素材不变时，检查器保留画布、镜头和当前秒数。发布了新的 GLB 时，素材身份和秒数仍有效就用新版绘制同一时刻。文件实际内容与清单摘要不一致时，目录显示错误，补齐导出后可以再次刷新。

Timeline、检查器字段和图画布按各自引用合同读取对应的资源领域，已读目录按领域共用。动画字段选择、拖到轨道添加片段和拖到已有片段替换，都按当前角色范围查询。未指定角色时，可选用目录中的全局动画。

## 从空工作区开始

空白画布点「新建图」，输入名称并创建。用画布左上的「添加节点」按名称搜索，例如搜「大于」选择「小数大于」。点节点后，在右侧「端口默认值」填写参数。从输出端口拖到输入端口即可连线。项目节点来自启动时指定的 `NodeCatalog`，用同一套操作创建与配置。

点「保存」写入作者工作区。点旁边的「下载数据」取回当前保存修订的 ZIP。ZIP 沿用作者目录，包含当前图或 Timeline、布局、引用的共享子图及其传递依赖和图使用的变量声明。业务项目从 `Graphs/<目录>/graph.json` 的 `allNodes` 读取节点，使用 `type` 识别节点，读取 `_inputPortValues` 和 `outConnections`。项目源码中已持有的节点定义和业务实现随项目自己的版本管理。

用 `Start.ps1 -Workspace <作者目录>` 打开独立工作区。目录不存在时，宿主在启动时创建它。要新建共享子图或 Timeline，在 Project 的「新建」菜单选「作者文档」，再选择相应类型。新建普通图自带 `start` 入口，启用「快速预览」即可运行草稿。给入口连接节点后，预览会按当前草稿重新执行。保存会同时写入图和它的变量声明。在同一工作台会话切回已打开的文档时，工作台核对保存修订并复用未变化的原文。其他窗口修改过的文档会重新读取，本地草稿会保留并提示外部修改。

在 Project 选中文档根项，在检查器用「重命名」和「应用名称」修改显示名。顶栏、Project 与检查器会随草稿显示新名。可撤销改名或用「还原」恢复已保存名称。点「保存」并重开文档后可读回新名，原有的文档路径、身份和引用继续可用。

右击普通图的空白画布，选择「添加图入口…」，填写 `alternate`。再从「添加节点…」添加比较节点和 `BtsmtlBranchFlowNode`，把入口的执行输出连到分支的执行输入，把比较节点的 `Value` 连到分支的条件输入。快预览的「图入口」会列出草稿里已声明的入口。删除入口节点时会同步移除声明，并保留至少一个入口。一次撤销可恢复被移除的入口、节点、连线和布局。Timeline 片段图和标记图的执行入口由各自的模板固定。

在节点图工具栏打开「黑板」，创建图作用域变量。右击画布添加与变量类型相同的「读取图变量」或「写入图变量」节点，再在检查器的「变量」中选择声明。把流程连到写入节点的「执行」，把读取节点的「值」连到要消费它的节点。变量声明保存在 `Variables/<变量所有者>/variables.json`。删除变量会先修改草稿。保存时若还有读写节点引用该变量，工作台会指出变量、图和节点，已保存的文档会保留。可以先移除或改绑这些节点，再和变量删除一起保存。把「片段时间示例」的同一片段图在两个标签页打开，保持「不预览」。在一页黑板里给「分支结果」改名并保存，另一页会更新黑板和节点的变量候选。两页同时编辑同一份声明时，工作台保留本页草稿并提示外部修改。

创建「共享子图」后，从「子图输入」的执行口连接图内的分支或其他执行节点，编辑并保存图体。在普通图或 Timeline 片段图中添加「调用共享子图」，在检查器选择目标，然后把调用方的执行口接到调用节点。保存后可通过调用节点上的按钮打开同一份图。端口身份不兼容时，先断开受影响的连线再更换引用。

在共享子图内选择调用目标时，候选会按当前草稿检查调用关系。直接或间接调用当前子图的候选不可选，检查器会显示循环引用原因。可从 Project 的「引用者」定位调用，再更换其中的引用解除循环。

共享子图自带执行输入。新建时可添加值输入和输出，填写名称并选择类型。已保存的共享子图可在图面板打开「参数接口」，增删或重排值参数、改名和调整类型。参数修改会显示在顶部的「未保存」状态。切换文档或收起面板会保留草稿，点「放弃接口修改」可丢弃当前接口的草稿。点「保存接口」、工具栏「保存」或按 `Ctrl+S` 均会提交作者修改。多份接口草稿按各自的保存事务依次提交。

改名和排序沿用端口身份，现有连线和调用默认值随之保留。新增输入时，已有调用节点会得到该类型的默认值。图内或调用方的连线仍使用某个参数时，保存会指出具体文档和连线。先断开连线，再修改类型或删除参数。接口写在 `inputDefinitions` 和 `outputDefinitions`，调用节点与子图锚点使用这些端口身份。

在一个标签页打开调用方，在另一页为共享子图的参数改名并保存。调用方的节点端口和检查器会自动显示新名称，已填的值和连线仍对应原端口。关闭快速预览也能收到更新。

在 Project 中选中共享子图，检查器的「引用者」会列出普通图、共享子图与 Timeline 图中的调用节点，点条目可打开该节点。列表包含已保存的文档和当前工作区的草稿。可把改绑和「删除文档」放入同一次保存。若另一个窗口已经移除你刚选的共享子图，或两个窗口的改动合起来形成循环，保存会指出调用节点并保留磁盘上的上一版。删除仍被调用的共享子图或仍被使用的变量声明时，也会列出引用来源。

选中目标后，如果另一个窗口修改了它的参数，保存会按当前接口检查换绑节点保留的连线和草稿新接的线。只加连线时，也会检查子图与所连节点的端口。错误会指出受影响的连线或参数默认值，并保留上一次保存的版本。按当前接口重新接线，或重新选择目标以刷新默认值，再保存。

新建 Timeline 后，使用「添加轨道」选择 `tree.track` 的逻辑域或表现域，再将游标移到要添加的时刻，用鼠标或键盘打开轨道头的菜单并添加 `tree.clip` 片段或标记。右键轨道的时间区时，添加位置取右键所在时刻。工作台会创建符合其角色的节点图及变量声明，并设置引用。保存并重开后，双击片段或标记可以进入它的图。要更换引用，在检查器打开「更换节点图」或「更换触发图」，也可把 Project 中同一文档的对应类型图拖到字段上。给图接上会被执行的数值节点，即可在快速预览查看输出。快预览在固定区域显示生成状态和端口值。窗口较窄时，可横向滚动查看完整结果。展开「详情」后，可在详情内滚动查看计算说明，预览更新时轨道仍保持在原位。 节点图的路线栏在生成中和收到结果时占用同一行高，画布上的端口可继续连线。

同一文档内复制片段会沿用它引用的节点图。新建片段或标记时，Timeline 修改和随之创建的图、变量声明共用一个撤销步骤。删除最后一个引用同一专属图的片段时，图会进入删除草稿。此时轨道菜单会标出缺失的文件并禁用粘贴，撤销删除即可恢复。要保留同一张图，可以先粘贴片段，再删除原片段。

## 文档与入口

资源字段的「浏览」会把字段下拉中的同一批候选按文件或角色映射列到 Project。需要角色映射的字段只列出当前角色已配置的值，拖到图上创建节点时也按目标字段的合同选择。没有可用角色时，字段和 Project 会显示相同原因。候选加载期间会保留已输入的搜索词。单击一项后点「查看资源」，检查器会显示该资源的引用者。目录中有匹配的动画素材时可以播放和定位到指定秒数。在 Project 双击候选项，或把它拖到原字段，即可填入引用。

项目宿主提供批量替换时，在资源检查器展开「替换所有引用」，选择范围和同类资源，检查影响后提交。工作台显示一份保存回执，并重新读取已打开且受影响的文档。提交页沿用普通保存的监听暂停时机，等回读结束再从当前修订恢复。其他客户端继续按各自修订监听。折叠后再展开仍可查看回执和读取清单。回读失败时可重试读取同一次已保存的结果。

项目树从 `documents/types` 读取类型和发现规则，以“文档 → 图／Timeline”展开。Project、检查器和打开文档的操作共用当前作者状态的内容树和条目列表。编辑器共用每份已保存文件的解析结果，显示当前文件时优先读取草稿。入口目录的 `isDefault` 决定默认入口；`entryGraph`、`transitionOrder`、`timelineOwnership` 与 `displayName` 由项目适配映射到正式存储成员。通用网页不按项目字段或根文件名推断职责。新建文档从创建目录获取根类型与初始配置，直接使用通用字段检查器编辑，返回的草稿仍经同一文档保存入口落盘。

快档的路线段携带 `conditionDependencies`，区分输入方案写入和默认读取。真实档对比复用已有帧缓存，显示读取范围、实际状态进出与该段条件依据；来源或输入修订变化时标明过期。静态路线与真实运行记录分别保持原来源。

打开检查对象不会清空已选预览根；图和 Timeline 的“预览此图／此 Timeline”按钮明确切换入口。完整入口目录由读取预览来源取得。编辑后自动生成预览时，回执只更新当前入口所属文档的条目，已读目录中的其它入口仍可选择。输入方案可从能力文档、独立图、独立 Timeline 或所选场景／角色创建，快速栏可直接打开所选方案继续加轨。路线视图同时显示输入轨和一组实际播放的 Timeline，按全局时间对齐，重复播放保留各自区段；跨文档区段打开正式所属文档后编辑。

在快预览中拖动文档 Timeline 的片段时，独立宿主用同一作业和已编译图重新取样，更新游标下的输出。连接项目 Player 时，改时结果还包含游标处的画面。手势结束前，标尺保持当前范围。等待最新候选或被拒绝时，状态栏提示当前仍显示上一次采用的路线，被拒绝时给出原因。按 Esc 取消本次拖动可恢复原时间和预览。松手后改动进入草稿，工作台按草稿重新生成，也可用「撤销」恢复。

「新建运行」按所选场景和输入方案提交后台录制。已经选中试玩会话时按所选构建录制，其余作业由宿主选最新发布构建。画面面板可见时采用量取的尺寸，关闭面板时使用宿主的 1280×720 作业尺寸。提交后按作业回执进入回看。Timeline 会标出 Player 拒绝采用的作业。点击失败原因或已封存作业的「查看运行回执」，可以核对 Player 构建、实际采用的内容及档案。只改输入后点「保存并应用」时，Host 用刚保存的输入修订创建同类录制。

快速栏真实运行使用同一作者方案的稳定身份，刷新目录后取得最新修订与实际方案下标，并沿原保存、编译、发布、采用和封存链执行。默认输入可回到其实际作者方案；多份根输入需要明确选择。没有作者方案、未确认载入场景或采用失败时显示原原因，实际运行结果从所选 Player 的归档读取。

## 前端开发

用 [`BuildWeb.ps1`](BuildWeb.ps1) 首次还原网页依赖并构建。如从 `web/` 启动开发服务，可先运行 `pwsh -File ../BuildWeb.ps1 -OutputDirectory ../wwwroot`。

| 命令（在 `web/` 下） | 作用 |
| --- | --- |
| `npm run dev` | 开发服务 <http://127.0.0.1:5368>，`/api` 与 WebSocket 代理到 5367 上已运行的宿主，修改后热更新 |
| `npm run typecheck` | TypeScript 严格类型检查 |
| `npm run build` | 类型检查后构建到 `../wwwroot`，构建前清空；`wwwroot/` 不入库 |

技术栈：React 19、TypeScript、Vite、dockview（停靠）、@xyflow/react（节点图）、dnd-timeline（Timeline）、zustand（状态）、Base UI（基础控件）、three（3D 视图）。

宿主的画面面板打开时加载画面代码。检查器找到与所选资源匹配的动画素材时加载动画预览代码。

| 目录 | 职责 |
| --- | --- |
| `src/shell/` | 停靠外壳、主工具栏、布局保存与弹出窗口、快捷键、地址同步、就绪标记、唯一主题文件 `theme.css` |
| `src/state/` | 全局 store、会话与播放、帧缓存、各面板数据模型、播放器连接 |
| `src/api/` | 作者、Player 与档案 HTTP，以及画面 WebSocket 的类型和读取入口 |
| `src/panels/` | 各面板；`registry.tsx` 登记内置与宿主扩展面板的组件 |
| `src/extensions.ts`、`src/sdk.ts` | 宿主扩展登记（停靠面板、画面工具、图检查器）与扩展导入入口 `@btsmtl/workbench` |
| `src/ui/` | 基础控件、组件头、空状态、身份折叠、虚拟列表 |
| `src/workers/` | 记录查询与格式化的 Worker |

## 使用项目自己的节点

从源码包根目录执行下列命令，可用独立工作台打开一个空作者工作区。`node-catalog.json` 是双角色协作示例项目提供的定义。

```powershell
$workbench = (Resolve-Path './Tools/BTSMTL.WebWorkbench').Path
pwsh -File "$workbench/Start.ps1" -Workspace ./example-authoring -NodeCatalog "$workbench/Examples/Host/node-catalog.json"
```

打开工作台，新建一张图，添加「搭档在场」和「选择夹击」。把 `start` 的执行输出连到「选择夹击」的「执行」，把「搭档在场」的「在场」输出连到「选择夹击」的「搭档在场」输入。填写「搜索距离」和「阵型」，保存，再点「下载数据」。解压即可把 `graph.json` 交给项目读取。若图引用了共享子图，把 ZIP 中原有的目录关系一起交给项目。 [节点定义原文](Examples/Host/node-catalog.json)

每项节点定义用 `type` 持有稳定身份，`name` 和 `category` 用于显示和搜索。`inputs` 和 `outputs` 各声明端口的稳定 `id`、显示 `name` 与 `type`。`flow` 表示执行口，值端口使用既有作者类型，例如 `bool`、`int`、`float`、`string`。值输入可声明 `default`，省略时取对应类型的作者默认值。修改名称会更新界面，已保存的节点类型和连线仍由原 ID 定位。更新目录后重启宿主。带节点目录启动时默认进入编辑。需要试用内置图时，可手动打开「快速预览」。

项目可在同一份目录的 `valueTypes` 声明自有值类型，例如 `support.ticket` 和 `support.queue`，并为每种类型指定 `storageType`。存储类型定义默认值的 JSON 表示。即使两种项目类型都用 `string` 存储，画布也按项目类型身份匹配连线。共享子图的输入和输出可选择这些类型，调用节点沿用子图端口的类型身份。

独立于连线的配置用节点定义的 `parameters` 声明。每项包含稳定的 `id`、`name`、`type` 和 `default`。字符串身份参数可给出 `choices`，每项用 `value` 保存项目里的稳定身份，用 `name` 显示给编辑者。例如工单示例在检查器显示「工程支持」，导出的节点保存 `parameters.queue = "technical-support"`。项目可以从自己的资源目录生成这些候选，并用相同身份解析导出的配置。参数值写在节点的 `parameters`，端口默认值写在 `_inputPortValues`。 [工单节点目录](Examples/TicketRouting/node-catalog.json)

工单示例带一张已接好线的图。编辑「分派工单」的配置后，示例程序读取下载的 ZIP，按节点类型和连线找到分派规则，然后应用到项目传入的工单。要复用路由规则，可以新建共享子图，将值参数设为 `support.ticket`，再从调用方接入相同类型。 [运行工单示例](Examples/TicketRouting/README.md)

## 接入 .NET 宿主

[宿主示例](Examples/Host/Program.cs)在创建服务前注册项目自己的依赖，再用 `MapStandaloneWorkbench(workspace)` 挂载图、共享子图、Timeline、变量与 Float32 快预览。独立启动项目 `StandaloneApp` 也调用这个入口。`Standalone` 类库负责作者和预览服务，`StandaloneApp` 负责启动进程。示例自己的 `/api/example-host` 返回注册的项目名。

从源码包根目录构建网页并启动示例。

```powershell
$workbench = (Resolve-Path './Tools/BTSMTL.WebWorkbench').Path
$exampleHost = Join-Path $workbench 'Examples/Host'
$workspace = Join-Path (Get-Location).Path 'example-authoring'
New-Item -ItemType Directory -Force -Path $workspace | Out-Null
& "$workbench/BuildWeb.ps1" -OutputDirectory "$exampleHost/wwwroot"
dotnet run --project "$exampleHost/WorkbenchExampleHost.csproj" --no-launch-profile --disable-build-servers -- --contentRoot $exampleHost --Workspace $workspace --NodeCatalog "$exampleHost/node-catalog.json" --urls http://127.0.0.1:5370
```

`Start.ps1` 和外部宿主使用同一个 `BuildWeb.ps1`。脚本按锁文件还原编译所需的依赖，并将网页写入指定的 `wwwroot`。构建会替换输出目录中的文件，请为宿主使用专有的网页目录。

示例宿主默认按同目录的 `packages.lock.json` 还原 .NET 依赖。将示例移到自己的仓库时，带上该锁文件。需要调整依赖时，先用 `dotnet restore <示例宿主.csproj> --force-evaluate -p:RestoreLockedMode=false` 更新锁文件，再按上面的命令启动。

打开[示例宿主](http://127.0.0.1:5370)，按上面的双角色协作示例建图。保存并下载后，在另一个终端读出刚刚保存的节点身份、参数和连线。也可把下面命令的路径指向作者工作区原文件。

```powershell
dotnet run --project ./Tools/BTSMTL.WebWorkbench/Examples/Host/WorkbenchExampleHost.csproj --no-build -- --read-graph '<解压目录>/Graphs/<图目录>/graph.json'
```

项目读取示例使用标准库 `System.Text.Json`。项目节点的执行由本项目负责。要试用内置图快速预览，启动时可把 `--Workspace` 指向随包的 `Examples` 目录，打开预置普通图。要使用随包的动画素材，在启动命令末尾添加 `--AnimationLibrary "$workbench/Examples/AnimationLibrary/library.json"`。

将示例移到自己的仓库时，把 `ProjectReference` 改为源码包中的 [BTSMTL.WebWorkbench.Standalone.csproj](Standalone/BTSMTL.WebWorkbench.Standalone.csproj) 路径。需要接入项目的文档、资源、编译发布或 Player 时，按业务需求挂载[对应适配接口](API.md#分层与适配接口)。

项目宿主可通过 `MapAuthoringMacroInterfaceApi` 接入同一个共享子图参数事务。宿主提供可编辑的 `BtsmtlGraphDocument` 文件范围、值类型及正式端口默认值。共享子图的创建表单、参数保存和调用候选沿用工作台的公共作者逻辑。 [宿主接口](API.md#分层与适配接口)

接入自己的 Player 时，由 `IPlayerAdapter` 提供构建目录、运行目录、录制和快预览输出规则。通用绝对路径可用 `PlayerInputPreparation.OutputDirectory` 规范化。 `CreationParameters` 返回项目默认录制通道，例如数据采集宿主可只返回 `logic`。Player 以实际支持的通道握手，采集图像时明确声明 JPEG。并行加开 Player 的条件由适配器根据已测峰值工作集决定。 [作业目录、通道与回执](API.md#正式作业与档案)


## 接入网页扩展

[文档信息面板](Examples/Extensions/DocumentInfoPanel.tsx) 使用 `@btsmtl/workbench` 读取当前作者文档，通过 `authoringDocumentName` 显示文档当前的作者名称，并单独显示保存修订。要运行示例，在解压目录的 PowerShell 中执行以下命令。

```powershell
$env:BTSMTL_WORKBENCH_EXTENSIONS = (Resolve-Path './Tools/BTSMTL.WebWorkbench/Examples/Extensions/DocumentInfoPanel.tsx').Path
pwsh -File ./Tools/BTSMTL.WebWorkbench/Start.ps1
```

在工具栏选择「布局」→「文档信息」，再从 Project 切换作者文档。面板随当前文档更新，保存后显示新的修订。

编写自己的扩展时，复制[扩展的 TypeScript 配置](Examples/Extensions/tsconfig.json)，将 `extends` 改为源码包中 [web/tsconfig.extension.json](web/tsconfig.extension.json) 的绝对或相对路径，并在 `include` 中列出扩展源文件。安装依赖后，从 `web/` 目录运行 `npm exec -- tsc --noEmit -p ../Examples/Extensions/tsconfig.json` 检查示例。将 `-p` 后的路径换成自己的配置，可检查放在源码包之外的扩展。

给外部 .NET 宿主构建网页时，将 `BTSMTL_WORKBENCH_EXTENSIONS` 设为宿主扩展入口的绝对路径，用 `BuildWeb.ps1 -OutputDirectory` 指向宿主目录下的 `wwwroot` 并构建。启动宿主时用 `--contentRoot` 指向包含该 `wwwroot` 的目录，作者与预览接口由 `MapStandaloneWorkbench` 挂载。

工作台构建统一使用 [web/tsconfig.json](web/tsconfig.json) 转换 TypeScript。`BTSMTL_WORKBENCH_EXTENSIONS` 接受以分号分隔的绝对入口路径。每个入口默认导出一个 `WorkbenchExtension`。

## 面板

| 类型 id | 标题 | 内容 |
| --- | --- | --- |
| `player` | 画面 | 具备 Player 能力的宿主可显示实时画面和档案 JPEG。档案的 Gizmos 使用同帧相机和角色根记录 |
| `resources` | Project | 内容（按类型列出的根文档及其图／Timeline）、场景（各 Unity 场景的当前发布按名字列出，旧修订与临时包收进历史）、动画资源；选中对象的详情与运行设置在检查器 |
| `graph` | 节点图 | 编辑作者图，查看预览路线、已发生节点、经过连线与端口值 |
| `inspector` | 检查器 | 选中对象的字段，身份信息统一在底部折叠 |
| `timeline` | Timeline | 编辑作者轨道和预览输入，查看快预览路线和已封存的实际播放区间 |
| `query` | 记录查询 | 按条件查询整条运行的记录 |
| `export` | 内容导出 | 当前内容的导出操作与结果 |
| `console` | 控制台 | 请求失败与运行消息 |

`graph` 和 `inspector` 可开多个实例，实例 id 为「类型 id-序号」。宿主构建时通过 `BTSMTL_WORKBENCH_EXTENSIONS` 注册扩展面板和画面工具。布局保存在浏览器本地，工具栏的「布局」菜单可恢复默认布局或打开面板。检查器打开 GLB 动画素材时加载 Three.js。

从「画面 → 播放器」更新代码失败时，面板保留失败提示。点「查看原因」会打开控制台并定位到本次更新记录。

支持档案的宿主可从「运行」选择已封存作业，或用带 `run` 和 `panel=timeline` 的地址直接打开。只打开档案时，Timeline 显示「运行路线」。已打开作者文档时，可从「选择 Timeline」切换到此视图。播放条按档案秒数排列，悬停可查全局与局部区间及完整 Timeline 身份，点击定位到该段的首个录制帧。打开对应的作者文档后，行名可以进入当前作者 Timeline。宿主通过 `IPreviewArchive.PlaybackFrames` 提供每个录制帧的时钟和 Timeline 播放。 [路线与档案接口](API.md#快速路线与快档画面)

## 外观与文字

主题变量只在 `src/shell/theme.css` 定义，外观照 Unity 编辑器：面板直接拼接、缝宽 2px，页签栏 22px，面板工具条 24px，正文 12px，数字等宽 11.5px。不使用带间距的圆角卡片、胶囊标签、图标底块、光晕、流动动画、渐变背景和装饰图标；状态写成普通字段。

- 面板空状态只用 `<Empty text="…" />`，一句话。
- 运行 ID、修订与哈希只在检查器底部 `<IdentityFold>` 显示。
- 悬停提示用 Base UI Tooltip，面板内不写说明段落。

## 地址与截图就绪标记

| 地址 | 含义 |
| --- | --- |
| `/?run=<id>&frame=<序号>&select=<种类:身份>&panel=<类型 id>` | 打开运行的第几帧（帧序号从 0 起），选中对象，激活该类型面板 |
| `/?document=<工作区相对路径>` | 打开作者根文档，例如 `Graphs/example-shared-calls` |
| `/?resource=<身份>&time=<秒>` | 在检查器绘制动画素材的指定时刻 |

页面加载时恢复地址，状态变化后以 `history.replaceState` 回写。`panel` 激活该类型第一个实例所在页签，没有实例时在默认位置打开一个；`select` 种类为 `node`、`edge`、`clip`、`track`、`actor`。

就绪标记写在 `<html>` 的 `data-*` 属性上，只有可见面板参与判断，帧或资源变化时先删除 `image-ready`：

- 档案写入 `data-preview-run`、`-frame`、`-frame-index`、`-content`、`-scene-revision`、`-input-source`、`-input-mode`、`-archive-job` 和 `-image-ready`，有值时一并写入 `-consistency` 与 `-input-revision`。帧号与一致性值取自当前帧的 `hostFrame`、`consistency.value`。指定 `panel=player` 时，就绪还要求画面面板解码并绘制目标帧的 JPEG。
- 素材检查器绘制指定时刻后写入 `data-resource-panel`、`-identity`、`-revision`、`-library`、`-source`、`-time` 和 `-image-ready`。

作者工具栏在当前文档载入后写入 `data-authoring-document`，值为工作区相对路径。

运行按实际已记录的来源分别报告 `data-preview-execution-kind`、`-execution-identity`、`-player-build`、`-editor-assembly-mvid`；各项为空时不写对应属性。3C `Tools/CharacterWorkbench/CapturePreview.ps1` 用无头浏览器打开上述地址并核对其所需属性。

## 接口与职责

`WorkbenchApplication.Create` 提供默认文件、静态文件与动画资源接口。作者文档、合同查询、资源、编译发布和预览通过对应适配接入；公共 `Player/` 持有作业、Live、代码更新与内容刷新，`Quick/` 持有静态路线、输入读取和快档调度。项目提供实际领域编译、输入换算、资源及不透明的运行值。逐操作请求、阶段与错误处理见[前端接口](API.md)。

快速路线按当前根文档和同一编辑视图捕获来源。入口为图或独立 Timeline，默认入口由适配标记。路线段显示条件写入和默认读取依据，内容与输入变化使旧结果过期；实际记录使用原输入日程并与静态计划并排比较。完整合同见[快速路线与快档画面](API.md#快速路线与快档画面)。

`Contracts/PreviewObservationContracts.cs` 定义宿主无关的帧：无损文本帧号、运行相对秒数、Actor 根变换、通道及可选一致性值。根与几何采用右手坐标、Y 轴向上、米，旋转为 `[x,y,z,w]`；项目负责正式数值和坐标换算。`RawJson` 保留正式读取模型的无损 JSON 文本，页面不重新解析其中的大整数。

可选 `IPreviewImageSource` 提供画面来源、构建显示字段，以及按正式作业和实际图像索引读取的图片。`PreviewImageApi` 持有 `/api/preview/players`、`/api/preview/player-jobs/{jobId}/frame-images/{imageIndex}` 与常驻 `/api/preview/live/{id}/view`。网页视频消息为 4 字节小端元数据长度和 UTF-8 JSON，像素经桌面壳共享画面区传递；元数据提供实际采样来源与时钟、尺寸、方向、媒体类型及适配公共坐标的列主序 `worldToClip`。

`AnimationResourceApi` 按清单哈希核对 glb 后按内容版本提供 `/api/resources/animations` 与分段文件读取。

## 构建守护

在开发仓库构建解决方案时，DependencyGuard 检查项目类型名、网页 API 注册和作者字段声明。运行守护前，先按「前端开发」安装网页依赖，提供锁定的 Babel 解析器。解压独立包后，启动脚本会安装依赖、检查 TypeScript，再构建网页和 .NET 宿主。
