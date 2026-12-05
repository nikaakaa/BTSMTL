# Web Workbench 前端接口

本文按实际界面操作说明 HTTP、WebSocket 和数据合同。BTSMTL 工作台挂载作者文档、合同查询、资源、编译发布、输入方案和播放器接口，持有播放器队列、常驻进程池、实时会话、内容刷新、画面传输及代码更新。BTSMTL 同时持有快速路线的输入日程、静态查询、路线推导、投影及快档播放器调度；项目适配解释作者合同、资源、输入、运行包和原生播放器值。UI 负责布局、手势和同一正式文档的本地编辑事务。

部署时让 Host、Player 和静态前端采用匹配版本。独立启动项目和外部 .NET 宿主引用同一个 [Standalone 类库](Standalone/BTSMTL.WebWorkbench.Standalone.csproj)，调用 [MapStandaloneWorkbench](Standalone/StandaloneWorkbench.cs) 接入作者与 Float32 预览服务。使用 `WorkbenchApplication.Create(args, configure)` 时，`configure` 在公共 JSON 配置之后、应用构建之前运行，可登记宿主服务和 JSON 转换。运行命令见[宿主示例](README.md#接入-net-宿主)。

## 接入与公共规则

- HTTP 使用相对路径 `/api/...`，JSON 请求使用 `Content-Type: application/json`，文本使用 UTF-8。HTTP 外层属性名为 camelCase，作者原文及节点成员保持正式存储命名（如 `AuthoringId`、`ID`、`m_...`）。本文路径参数用 `{name}` 表示，实际拼入时编码。
- WebSocket 使用同源的 `ws://` 或 `wss://`。Vite 当前把 `/api`（含 WebSocket）代理到 `http://127.0.0.1:5367`；联调其它端口时，UI 开发配置应指向该实际 Host。
- 独立服务用 `StandaloneAuthoring` 将核心图、Timeline 和变量声明接到公共文档服务，并用 `MapAuthoringEditorApi` 提供源图投影、类型、端口、字段与元素查询。用户从 `--Workspace` 传入作者目录。项目发布、运行与资源语义由项目宿主提供。
- 作者文件的 `content` 是完整 JSON 原文字符串。使用 `skillJson.ts` 读取、编辑和写出，保留大整数、`1.0` 等整数值浮点和 `3.40282347e+38` 等指数形式。 [前端 JSON 读写](web/src/state/skillJson.ts)
- 公共帧键、64 位身份、序号、FP Raw 和修订保持字符串。定位请求只提交 `position:{hostFrame:"目标键"}`，由原 Host 按实际采用内容解释；网页不转换为 SDK 帧或 Timeline tick。
- 查询分页有两种原合同：作者查询用 `hasMore`，档案分页用 `nextOffset`（终点为 `null`）。按各自回执翻页，不把二者混用。
- 三维公共几何采用右手坐标、Y 轴向上、米；四元数顺序为 `[x,y,z,w]`。画面使用实际 `flipY` 和列主序 `worldToClip`。

## 分层与适配接口

依赖只能从上往下：项目 Host → 项目适配 → BTSMTL 工作台（Host 库、Contracts、Authoring、网页）→ BTSMTL 核心。项目用 `ProjectReference` 引用 [BTSMTL.WebWorkbench.csproj](BTSMTL.WebWorkbench.csproj)，从 `WorkbenchApplication.Create` 建立 Host，再挂载实际需要的作者、资源或预览接口。工作台源码与网页不出现项目类型名、SDK 名和项目字段名，由 DependencyGuard 在构建期检查项目名称、通用网页路由和作者字段归属。项目只经以下接口接入：

| 接口 | 所在工程 | 项目提供 | 工作台挂载 |
| --- | --- | --- | --- |
| `IAuthoringDocumentAdapter` | `Authoring` | 文档类型与发现规则、根类型、默认入口、语义角色、文档内元素、存储形状、保存前规范化、变量类型候选 | `MapAuthoringApi(documents, resources)`：文档类型与目录、正文、编辑视图、保存、变量、适配者目录、引用替换 |
| `AuthoringMacroInterfaces`、`AuthoringSharedGraphs` | `Authoring` | 共享图的参数草稿、调用候选和同一事务的参数提交。宿主提供图文件范围、可用值类型和正式默认值 | `MapAuthoringMacroInterfaceApi(documents, interfaces)` |
| `IAuthoringContractAdapter` | `Authoring` | 类型、节点、字段、端口、Profile、引用、黑板、元素、曲线、工程、文档和应用查询 | `MapAuthoringApi(contracts)` |
| `IAuthoringResourceAdapter` | `Authoring` | 带领域的资源引用、资源作用域与文件子对象候选 | `MapAuthoringApi(documents, resources)` |
| `IAuthoringPublicationAdapter` | `Authoring` | 文档创建、删除、导出、发布范围与实际编译发布 | `MapPublicationApi(publication)` |
| `IPreviewInputAdapter` | `Authoring` | 输入片段、新建方案与录制导入 | `MapPreviewInputApi(inputs)` |
| `IPlayerAdapter` | `Authoring` | 包体、启动参数、输出目录、进程容量、项目参数、原生位置与时钟解释、归档合同和消息投影 | `MapPlayerApi(adapter, options)`：作业、Live、代码更新与内容刷新；返回 `Jobs/Live/Refreshes` 供组合 |
| `IPreviewQuickAdapter` | `Authoring` | 文档入口的语义 IR、声明默认值、Timeline、状态键、按键换算和快档运行包 | `MapPreviewQuickApi(adapter, players?)`：推导、作业、定位、改时、条件发布与播放器调度 |
| `IPreviewHost` | Host 库 | 宿主描述、来源、输入声明 | `MapPreviewApi(host, players?, archive?)` 返回项目模式、可启动的 Player 和档案能力 |
| `IPreviewArchive` | Host 库 | 归档读取，项目专有内容以 `PreviewField` 给出 | `MapPreviewApi(host, players, archive)` 挂载 `/api/preview/player-jobs/{id}/` 下的 archive、summary、geometry、source-map、frames、route/lanes、observations、logic、pose-layout、presentation、camera、input、curves、unavailable、frame-images |

上述接口按文档、合同查询、资源、编译发布、预览五组职责接入。规范 JSON 文本由 `BTSMTL.Authoring.Workspace.AuthoringJsonText` 提供，播放器的项目参数、内容身份与请求据此判等和存档。Project 文件浏览由 `MapProjectFolderApi(roots)` 挂载，项目仅提供正式根目录、挂载和文件身份。3C 专有的能力运行配置、扶墙和 MCP 诊断接口仍由项目 Host 挂载，网页专有界面由项目扩展入口登记。

字段的可调用 TypeScript 入口在 [api/authoring.ts](web/src/api/authoring.ts)、[api/preview.ts](web/src/api/preview.ts)、[api/player.ts](web/src/api/player.ts)、[api/resources.ts](web/src/api/resources.ts)。运行数据的解析器及导出类型在 [api/playerRecords.ts](web/src/api/playerRecords.ts)，图、调用、画面和资源类型在 [api/types.ts](web/src/api/types.ts)。这些文件供 UI 直接复用，不另写一套同名 DTO 或协议解析器。

## 界面操作与接口分工

| 界面操作 | 宿主提供的输入或处理 | UI 处理及输出 |
| --- | --- | --- |
| 打开根文档、FSM、子图或私有 Timeline | 文件快照、`document` 展开结果、图及元素稳定身份 | 维护当前文档、图实例路径和选择，渲染画布 |
| 添加节点、状态、转移、轨道或片段 | `queries/types`、`queries/type`、`queries/elements` 的正式类型、默认值、字段和端口 | 使用返回模板构造本地草稿；新增节点和状态自动选中交给检查器，不复制 C# 默认值或维护节点白名单 |
| Inspector 改字段、动态端口或引用 | 按当前未保存 `configuration` 描述字段、条件显示和端口；引用与黑板查询 | 显示对应控件，将结果写回原作者成员路径，并重查受影响的端口 |
| 拖节点、拉片段、框选、连线、复制删除、撤销重做 | 正式身份、作者文件与保存入口 | 手势及本地事务；节点位置和内容改回对应 JSON，统一保存。流图连线换接端点保留原连线 UID，换源时迁到新源节点的 outConnections，沿原事务撤销。每次鼠标移动无需 HTTP 请求 |
| 新建场景输入方案、添加按住或单按输入 | 场景角色及按键声明、`inputs/plans`、`inputs/fragments` | 选择实际角色和按键，编辑返回的方案／轨道／片段／图，保存整个变更闭包 |
| 保存并采用 | 文件写入、编译状态、输入修订、Player 刷新或作业回执 | 分别显示保存、编译、采用和作业阶段，按原状态地址继续读取 |
| 播放、暂停、逐帧、跳转、相机和试玩输入 | Live、内容载入、命令及真实 ACK、画面 WS | 管理控件状态；按实际内容时钟显示，按采样身份接收画面 |
| 回看结果、检查调用、端口与曲线 | 同一作业的分页档案、完整实际调用身份、可用性和原始值 | 按同一来源关联面板，保留缺失或不完整原因 |
| 动画资源及专用调参 | 动画清单／版本文件；已登记扩展的读写与命令合同 | 按元数据展示，不在 UI 实现运行算法 |

## 来源、能力与输入声明

| 方法与路径 | 参数 | 响应及用途 |
| --- | --- | --- |
| `GET /api/preview/host` | 无 | `{available,description}`；description 提供 `filters`、`inputLimit`、`player{available,reason}`、可选的 `defaultMode` 和 `modes`，各模式含 `available/reason/createsRun/defaultChannels` |
| `GET /api/preview/sources` | 无 | `Sources`：`scenes[{path,revision}]`、`quickScenes[{publication:{path,revision},scenePath,sceneGuid,sceneRevision}]`、`timelines`、`replays` 及正式目录 |
| `GET /api/preview/inputs` | `scene,revision` | `InputCatalog`：`revision,tickRate,actorTargets,localPlanRangeBasis,players`；各角色含 `localPlans,keys,values,requests` |
| `GET /api/preview/images` | 无 | `{available,description}`；图片适配能力 |
| `GET /api/preview/players` | 无 | `{items:PlayerBuild[]}`；`buildId,displayName,fields,rawJson` |

`IPreviewHost.Describe` 声明项目自身支持的模式。`MapPreviewApi` 读取一次正式构建可用性，将结果用于 `player` 和 `createsRun` 模式。缺少 Player 时，这些模式返回不可用原因。项目自身禁用模式的原因保留。纯作者预览和快速路线按项目声明提供。

同时传入 `MapPlayerApi` 返回的服务和 `IPreviewArchive` 时，`MapPreviewApi` 挂载网页档案查询，并返回 `archiveAvailable: true`。网页据此读取「运行」列表和回看地址，并按该宿主的 `MapPreviewImageApi` 读取已录画面。这些查询读取已封存文件，独立于可启动的 Player 构建。作业回执的 `cachedFrom` 指向复用的原录制作业，清单与帧保留原执行身份。

`scenes` 的 `path` 与 `revision` 成对传递。`timelines` 每项含可直接用于 Load 的 `content`，以及 `contentIdentity/contentRevision/bindingRevision/tickRate/scene/bindings`；不能把它改装成场景输入来源。

输入选项使用宿主实际返回的 `actorId`、本地方案的 `id/documentPath/path/revision` 与各 `schemes[].id/index`。快速栏按 `documentPath/inputId/schemeId` 匹配实际目录，再把 `path/revision/index` 交给播放器的 `inputPlanRoot/inputPlanRevision/schemeIndex`，不按名称或旧下标代选。按键类型为 `Button/Scalar/Vector2`，值与请求映射来自声明；按键不能由 UI 按角色名或技能名写死。方案 `rangeEndSeconds` 是日程内的相对秒数，SDK 起点由实际载入决定，不能据此伪造绝对 SDK 帧。

## 快速路线与快档画面

宿主声明 `description.quickAuthoring` 时，快速预览的来源是作者 Timeline。此类请求使用 `scenePath: null` 并省略 `scenePublication`。回执中的 `source.revision` 标识本次采用的 Timeline、图引用和变量声明组成的作者快照，`source.sceneRevision` 为 `null`。`source.documents` 列出实际参与的作者文档以及各自的编辑修订和保存修订。

入口目录通过 `POST /api/preview/quick/describe` 读取。跟随编辑的作业在 `status.description.documents` 更新当前入口所属文档的入口条目，网页按 `documentPath` 更新已读取的目录。

内置宿主使用 BTSMTL Float32 编排运行时执行普通图入口、Timeline 的逻辑域和表现域。Timeline 两个执行域的容量由 `OrchestrationTimelinePreparedRoot.PrepareRuntimeCapacities` 统一计算，宿主提供数值方案和存储。`plan.graphExecution` 返回 `{kind:"completed",series}` 或 `{kind:"failed",error}`。普通图的可恢复入口在预览范围结束时仍运行，会返回 `{kind:"inProgress",series}`。结果通过 `series[].{clipId,documentPath,graphId,nodeId,portId,invocationPath,samples}` 关联作者位置，其中 `samples[]` 为 `{seconds,value}`。普通图入口的 `clipId` 为 null，`sourceType` 为 `graphExecution`，`segments` 为空，`duration` 是最后执行时刻或达到的预览范围。样本按秒数递增，首个输出和其后发生变化的值入列，同一帧保留同一调用位置上该端口最后一次求值结果。 `documentPath` 指向端口的实际作者文档，`invocationPath` 区分同一子图的不同调用。其他宿主可以省略 `graphExecution`。

快速路线由 BTSMTL `QuickPreviewService` 执行，当前协议为 `btsmtl.native-timeline-preview/4`。项目适配捕获选定作者入口，并提供同一内容的语义 IR、声明默认值、子图、Timeline 内容与状态键。BTSMTL 建立静态查询、读取输入日程、推导路线并发布通用条件操作；项目适配把结果写成其正式运行包。存在播放器时，公共服务随后复用或启动隐藏的快档 Player、载入该包并定位，不经 Editor Native 预览作业。未注册播放器或目录缺包时，作业仍以 ready 交付计划，player/frame/adoptedMode 保持 null，notes 说明画面不可用；不会为纯路线写画面包。

| 方法与路径 | 输入与输出 |
| --- | --- |
| `POST /api/preview/quick/describe` | `PreviewQuickTarget{scenePath,root?,scenePublication?}`。无 `root` 时列出文档及入口。带 `root` 时返回来源、机器、输入方案、声明、`root.defaultInput` 和运行条件候选。入口读取或编译失败时仍返回 HTTP `409`。已经打开执行环境时，`data` 保留本次读取的 `actorId` 和 `actorScope`，`root` 与 `source` 为空，以便检查器继续列出该角色的引用候选。 |
| `POST /api/preview/quick/plans` | `PreviewQuickRequest{mode:"quick",target,sourceRevision?,input,outputDirectory,rangeEndSeconds?,timeoutSeconds?,initialSeconds?}`；创建同一公共作业，推导并准备快档 Player。 |
| `GET /api/preview/quick/plans/{jobId}` | 读取作业、来源修订、计划、实际采用档位和播放器；可带 `stage` 等待阶段变化，最长 10 秒。 |
| `POST /api/preview/quick/plans/{jobId}/seek` | `{requestId,sourceRevision,inputRevision,seconds}`；返回同一作业的新采样和实际画面槽序号。 |
| `POST /api/preview/quick/plans/{jobId}/retime` | `{requestId,sourceRevision,inputRevision,timelineId,clips:[{clipId,startRaw,endRaw,clipInRaw?}],seconds}`。路线使用本次候选和其余 Timeline 已采用的时间。独立宿主用已编译节点图重新取样，返回 `plan.graphExecution`。有播放器时以其回执确定采用结果，并在成功后返回画面槽。拒绝候选时保留上一份已采用路线。正式作者文件由保存接口写入。 |
| `POST /api/preview/quick/plans/{jobId}/cancel` | 取消该作业并报告释放结果；请求已发不表示取消已完成。 |

网页通过 `POST /api/preview/quick/plans?lifetime=page` 把作业挂在创建请求上。宿主发送一行 NDJSON 受理回执并保持响应连接，页面断开时用同一取消流程停止它创建的作业。新请求在接替旧作业期间断开时，宿主让已发出的载入完成，并在旧作业取消后的空闲期回收 Player。作业退出或普通图执行完成时响应结束，最后一份结果仍可用作业 ID 查询。从浏览器历史恢复缓存页时，工作台读取当前来源并创建新的快预览。命令行直接调用 `POST /api/preview/quick/plans` 时收到完整 JSON 回执，并可显式取消。

Timeline 作业在 `ready` 后继续持有改时所需的作者快照与编译结果。取消、失败或被新作业接替时，宿主释放改时状态和 Player 发布上下文，保留最后一次采用的路线回执。被接替的作业在当前 Host 会话中以压缩回执保留，可继续按原作业 ID 查询完整状态、来源说明和端口取样。随后向该作业提交 `/retime` 返回 `preview_not_ready`。普通图完成后仍可按原作业 ID 读取执行结果。

`root` 分为 `nativeDocument`、`webEditingView`、`authoringDocument`，均携带 `authoring{documentPath,savedRevision,entry}`；网页来源另带同一正式文档的 `editingView`。入口是 `graph{graphId,machine}`、`timeline{timelineId}` 或 `graphEntry{graphId,entryId}`，分别对应项目状态机连看、单独 Timeline 和独立宿主的普通图入口。目录条目使用 `isDefault` 声明默认入口。独立宿主创建普通图和 Timeline 时在草稿回执的 `previewEntry` 中给出同型的默认入口，网页可在首次保存前直接使用。共享子图通过调用方执行。场景选择以 publication.path＋revision 精确关联 quickScenes，quick 使用其 SceneAsset 身份，真实档继续使用原正式场景包。

`input.source` 为 `rootDefaults` 或 `documentInput{documentPath,savedRevision,inputId,schemeId}`，`input.revision` 与 `sourceRevision` 为 null 时按本次捕获的正式来源推导，非 null 时须匹配本次修订。输入 Timeline 的回调时刻、同刻冲突与非法节点由公共读取器处理；条件写入在 BTSMTL 处理，预览按键经项目的 `IPreviewInputKeyAdapter` 换成输入值和动作请求。API 的显式 `points/conditions` 覆盖须成对提供；网页只提交方案来源，不另造覆盖日程。

正数 rangeEndSeconds 指定快预览范围上限。省略或传 0 时，以所选输入方案的终点为准。独立宿主的非循环 Timeline 在没有输入方案终点时使用本次编译的时长，片段改时后使用候选 Timeline 的时长。其他入口在没有输入方案终点时默认使用 10 秒。

`root.defaultInput` 为根默认输入实际对应的 `documentInput`，没有唯一作者默认方案时为 null；它让“编辑所选输入”和真实运行沿同一方案往返，不改变根默认选择规则。`root.sceneApplyUnavailableReason` 由项目适配声明；非 null 时快速栏显示原因并停用真实场景应用，快速预览继续可用。切换检查对象保留已选预览根，作者可用“预览此图／此 Timeline”明确更换根。路线视图按全局时间摆放输入 Timeline 与各次播放；同一 Timeline 的重复播放保留各自区段索引，跨文档区段先打开其正式 owner 再编辑。

快预览通过同一次作者文档变更查询跟踪 `source.documents` 的保存修订，以及所选方案所属文档的保存修订。根默认输入使用 `root.defaultInput` 所指文档。宿主在该批修订检查中共用父目录的列表，只读取请求所列的文档。收到新修订后，网页沿用当前入口和方案身份，重新读取来源并推导。

作者面板补读文档时，若草稿、执行范围和已读修订一致，且新读到的预览依赖也符合本次捕获的保存修订，网页沿用现有来源和作业。保存修订或草稿发生变化时，按当前内容重新推导。

快速栏“真实运行一次”先提交聚焦字段、保存完整编辑并刷新输入目录，再按稳定身份准备所选日程；回到预览根所属文档，沿既有 `documents/apply` 编译、发布和所选 Player 采用流程封存。新作业消费采用后的场景包，采用失败、场景不匹配或输入方案缺失时报告实际阶段；快速路线的条件假设仍由真实记录确认。

`root.inputSchemes` 同时包含当前入口的根方案和适配声明属于当前场景、角色的场景方案。根方案只有一份时提供默认选择；同一入口存在多份根方案时，`root.currentInputScheme=null`，网页要求作者明确选择，不按目录顺序代选。场景方案仍只允许原正式按键写入。网页编辑图进入输入目录前，必须沿所属文档适配收集为同次捕获的正式图形状。

结果 `plan.sourceType=staticInference`，clock 使用秒和正式来源身份。路线按执行实例分道：`plan.instances[]` 为 `{id,parent,carrier,root,documentPath,start,end,endReason,command}`，一个实例是运行一份根图的对象，子实例记父实例编号与生成它的指令位置；`segments[].instance` 指向所属实例。入口实例为 0；适配器经 `IPreviewQuickCapture.Spawns` 声明生成点（生成节点的图/节点、被生成对象的载体名与根图文档），路线经过生成点时，被生成对象按自己的根图从生成时刻另起实例（运行条件取默认值，最多 3 层、32 个实例），`command` 为生成节点位置。BTSMTL 核心只收集 Timeline 回调图里立即执行的动作扩展调用及其时刻，不解释扩展语义。`segments[].conditionDependencies` 回报该段实际推导所读取的条件，每项为 `{key,label,written}`；`written=true` 表示本次路线依赖输入方案中的条件写入，默认读取也保留并标为 false。未知谓词键使用所在图与节点的稳定身份；过期条件写入会报出输入 Timeline 的元素位置。

真实运行档案由 `GET /api/preview/player-jobs/{id}/route/lanes` 返回 `{instances,segments,frameSeconds}`。项目在 `IPreviewArchive.PlaybackFrames` 中按 `/frames` 的序号提供每帧相对秒数和实际 Timeline 播放，包括没有播放事件的帧。播放携带录制时的实际调用及父调用。BTSMTL 按调用的对象身份（`objectHandle`，其次 `actorId`、`objectSlot`）分道，同一对象同一播放身份在连续帧上合成一段。调用链上首个属于其它对象的父调用即父实例。真实档案的生成指令位置 `command` 为 null。需要节点、端口或其它逐帧诊断时，按对应帧请求 `frames` 或 `observations`。

预览条件字段按 `pickerKind=preview-condition` 消费 `root.conditions`，候选和条件写入的归属检查使用同一次入口编译。未由 Timeline 片段提供的状态读取按正式 `EffectiveRead` 规则作为运行数据候选，片段已经提供的状态仍由实际区间决定。网页只采用与当前入口请求配对的描述；来源变化后重新读取，不能沿用旧入口候选。输入片段草稿的 `graph` 必须是可立即编辑的 `allNodes/outConnections` 形状，节点与连线均带身份；正式存盘转换仍由所属文档适配完成。

切到真实档时，网页保留同一来源和输入方案的快速路线，按正式程序绑定关联已缓存真实帧中的状态进入、退出事件，并并排显示条件依赖。该对比只使用当前帧缓存，明确显示已读范围；没有读到的历史不当作状态没有发生。内容、场景或输入方案变化后显示过期原因，不把静态计划写进真实运行记录。

作业 `player{liveId,processId,width,height}` 指明实际快档 Player。网页按 host.description.player 隐藏不可用的画面面板、真实运行及代码更新入口，并停止相关请求；纯路线仍可定位游标。像素只经桌面壳的 `quick` 共享画面区传递，网页按 `surfaceSequence` 读取槽并采用实际 `flipY`。普通浏览器只得到采样元数据。`adoptedMode` 只在运行端实际 Ready 后报告；success/pending、原 code/message/rawJson 以及 cleanupErrors 分别保留。成功、在途、失败分别使用 HTTP 200、202、409。部署与实际检查范围由项目接入记录持有。

## 作者文档与输入方案

作者内容以工作区文档为单位读写：`documentPath` 为工作区相对路径，`kind` 为文档种类（如技能、Timeline）。读写都带修订：编辑视图 `editingView` 为 `{writes:[{kind,documentPath,expectedRevision,files:{<相对路径>:<完整 JSON 原文>}}],reads:[{documentPath,revision}],execution?,scene?}`，`writes` 是本次未保存内容，`reads` 是查询所依据的已读修订；任一修订与磁盘不符时拒绝，不覆盖外部修改。查询都可带同一 `editingView`，按未保存内容回答，不需要先保存。

保存事务先读取一次工作区并核对 `reads` 与 `writes` 的修订。修订匹配后，项目适配器用这份快照整理草稿。存储按同一份快照校验并原子提交；修订不匹配时，工作台收到 HTTP 409 和发生变化的文档修订。

宿主在 `AuthoringDocumentType` 设置 `DeleteThroughPublication` 时，该类型通过 `IAuthoringPublicationAdapter.Delete` 删除。编辑视图提交这类文档的 `deleted:true` 会收到 HTTP 400。普通保存继续处理该类型的创建与编辑。

| 方法与路径 | 参数或请求 | 响应 |
| --- | --- | --- |
| `GET /api/authoring/documents/types` | 无 | `types` 为文档类型目录。条目的 `deleteThroughPublication` 声明专用删除入口，`features` 声明 `projectTools` 与 `animationLibrary`。独立宿主的 `features.dataWorkspace` 给出作者工作区位置和下载入口可用性。语义角色随单份文档返回 |
| `GET /api/authoring/documents` | `kind?` | 文档目录及适配提供的元数据 |
| `GET /api/authoring/documents/content` | `documentPath`，可选 `revision` | 文档原文与修订；带上已读 `revision` 且未变化时只回 `{success, changed:false, revision}`，不含正文 |
| `GET /api/authoring/documents/download` | `documentPath`、已保存的 `revision` | 独立宿主返回 `application/zip`。从同一保存快照取得所选图或 Timeline、共享子图及其传递依赖、对应变量声明的原文。归档保留相对于作者工作区的路径。所选文档修订变化时返回 409 |
| `POST /api/authoring/documents/changes?wait=20` | `[{documentPath, revision, includeContent?}]`，同一路径可带多个读取方的修订 | 返回 `{success, changes:[{documentPath, revision, document?}]}`。每个路径只查询一次，当前修订与任一约定修订不符时返回一项。请求 `includeContent` 的读取方修订落后时附现存文档原文。空修订表示文档缺失。 |
| `GET /api/authoring/documents/elements` | `kind?` | 文档种类的正式模板 |
| `POST /api/authoring/documents/editing-view` | `editingView` | 按编辑视图解析后的文档快照，不写盘 |
| `POST /api/authoring/documents/elements?contentDomain=` | `editingView` | 所选领域的作者资源候选，包含本次草稿中的改名、新增和删除 |
| `PUT /api/authoring/documents` | `editingView` | 保存作者文档，返回 `{success,documents}`。修订冲突以 409 返回 `documentConflicts` |
| `POST /api/authoring/documents/apply?documentPath=` | `{editingView,preview?,job?}` | 保存并调用对应内容的编译，按需刷新 Live 或提交作业，见下文 |
| `POST /api/authoring/documents/document?documentPath=` | `{graphId?,editingView?,reuseReadSources?}` | 文档的图、引用关系及作者来源，无需先创建运行 |
| `GET /api/authoring/documents/creation-options` | 无 | 创建类型、根类型、正式初始 configuration 与语义角色 |
| `POST /api/authoring/documents/create` | `{type,parameters:{configuration,entryGraph}}` | 未保存草稿，含 documentPath/rootFile/identity/name/files；名称取根合同的 displayName 字段 |
| `POST /api/authoring/documents/delete?documentPath=` | `{expectedRevision,editingView}` | 宿主的专用文档删除回执。宿主可以按自身领域检查授予、外部引用和共享内容 |
| `POST /api/authoring/documents/exports/{kind}?documentPath=` | 对应导出请求 | `CompilationReport` 或导出产物回执 |
| `GET /api/authoring/documents/exports/files/{kind}/{key}/{path}?documentPath=` | 可选下载名 | 原导出文件 |
| `GET /api/authoring/publication/scopes` | 无 | 适配提供的发布范围目录（载体）；产品由项目适配自行确定，编辑器不选择 |
| `POST /api/authoring/references/replace` | `{action,domain,oldValue,newValue,context?,expectedRevision?}` | 文件差量、读修订及 `affectedDocuments` 完整文档路径。`files` 每项包含作者文档路径 `documentPath`、文档内路径 `relativePath` 和命中字段的已登记执行范围 `contexts`。`context` 用于查找匹配字段，共用字段的全部已登记范围均须满足映射合同。适配者通过 `RequiresMappedContext` 标记必须解析到执行范围内映射的字段 |
| `POST /api/preview/inputs/plans?documentPath=` | `{scene,sceneRevision,actorId,schemeName,rangeEndSeconds}` | 新方案、Timeline 与布局草稿，随后经通用文档保存 |
| `POST /api/preview/inputs/recordings?documentPath=` | `{archive,scene,actorId,planId?}` | 从已封存归档导入方案并返回内容、输入修订及文档回执 |
| `POST /api/preview/inputs/fragments` | `{scene,sceneRevision,actorId,key,operation,startSeconds,endSeconds}` | 正式轨道、片段、图和变量草稿 |
| `GET /api/project/folder` | `path?`，空值列正式根 | 文件夹、文件与适配提供的文件身份 |

目录与查询另有 `GET /api/authoring/catalog` 及 `POST /api/authoring/types/describe`、`/scopes/read`、`/resources/objects`、`/documents/queries/variables`、`/documents/variables/edit`，请求合同见 `Contracts/SkillAuthoringContracts.cs`。合同查询由 BTSMTL 挂载并交 `IAuthoringContractAdapter`，作用域与对象候选交 `IAuthoringResourceAdapter`。

`GET /api/authoring/catalog` 可用 `adapter` 和 `domain` 选择目录，例如 `?domain=animation-clip`。目录条目只含 `value/display/context/revision`，条目 `data` 由引用、范围与资源对象等单项查询给出。使用同一选择上次返回的 `revision`，目录未变化时返回 `changed:false` 和 `domains:null`。请求未指定适配者和领域时，读取同一来源的全部目录，以供跨领域查看。

`/api/authoring/documents/queries/variables` 返回声明、可新建类型的 `choices`，以及已有声明额外使用的 `existingTypes`。类型元数据按保存的 `m_TypeId` 描述。枚举成员从当前平台解析出的正式 CLR 类型取得，作者文件沿用原类型身份。网页用两者的身份索引绘制黑板，用 `choices.types` 提供新建候选。

导出成功后，`fileName` 和 `downloadUrl` 描述主下载，`files` 列出可独立下载的配套文件。宿主提供 ZIP 时，包内条目使用 `files` 给出的相对路径，解压后可保留编译产物的目录结构。

3C 的 `/api/authoring/abilities/runtime/read` 与 `/configure` 由项目 Host 挂载，供 Unity 原生发布绑定读取、回写运行资产目标。

`inputs/fragments.operation` 仅为 `hold` 或 `press`。`hold` 使用给定起止秒数，`press` 的终点由宿主取起点加一个正式 tick。前端沿返回的身份、节点类型和完整片段写入，不另造按键位映射。

切回同一会话已打开的文档时，网页向 `documents/content` 提交本地保存修订。匹配时复用浏览器持有的原文，变化时将新修订交给外部修改的采用逻辑，再按当前编辑视图请求一次图投影。

图响应的 `sources` 每项以 `document` 声明文档路径和修订。`sourceFiles` 装载该修订的原文，`projectedFiles` 只列出需要以图投影替换的文件。客户端仍持有 `editingView.reads` 中的原文时，可以请求 `reuseReadSources:true`。宿主按文档路径和相同修订将 `sourceFiles` 设为 `null`。该修订由请求中的草稿改变时，宿主返回实际捕获的原文。把 `projectedFiles` 按路径覆盖到对应原文即可得到编辑视图的文件内容。

图响应的 `elements` 仅包含正在打开的文档，供检查器按作者位置展示字段。引用字段在需要候选时将合同声明的 `contentDomain` 交给 `POST /api/authoring/documents/elements`，可以选用其它文档及其内嵌元素提供的引用。显式请求全工作区编辑视图仍使用 `POST /api/authoring/documents/editing-view`。变量草稿编辑回执含变更后的声明、作者文档和编辑视图。

文档修订对应文件内容，技能文档的 `sourceRevision` 对应正式作者内容闭包。运行图叠加需要匹配 `programId/programRevision` 及实际调用。未保存内容改变后，工作台标记旧运行值已经过期。

文档 `relations` 从节点正式字段合同读取引用：`source` 给出原 owner、文件、graphId、nodeId、fieldId 与 serializedMemberPath；`target` 给出 `kind=graph|timeline`、id、displayName、owner、ownerName、file。图目标保留 role 与 ownership；Timeline 目标的这两项为 null。节点标题按钮、双击与检查器引用入口消费同一关系，先打开目标 owner，再按 kind 打开节点图或 Timeline；不从节点名称猜目标，也不要求先运行到该节点。

### 类型、字段、端口和模板

下表都为 `POST`，查询串带 `documentPath`，请求体可带 `editingView`。`offset` 默认 0 且不得为负，`limit` 默认 128、范围 1～128；分页结果还包含 `total/offset/limit/hasMore/items` 等查询字段。

| 路径 | 请求 | 核心数据 |
| --- | --- | --- |
| `/api/authoring/documents/queries/types` | 查询串 `search?`；体 `{offset?,limit?}` | 实际节点类型；`type,clrType,family,kind,nativeType,timelineDomains`，`clrType` 可以为 null |
| `/api/authoring/documents/queries/type` | `{type,configuration?,graphId?,offset?,limit?}` | 默认或当前草稿 `configuration`、字段分页及独立的端口可用性／分页 |
| `/api/authoring/documents/queries/nodes` | `{graphId?,offset?,limit?}` | 节点 |
| `/api/authoring/documents/queries/fields` | `{graphId,nodeId,offset?,limit?}` | 节点字段 |
| `/api/authoring/documents/queries/ports` | `{graphId,nodeId,offset?,limit?}` | 节点端口 |
| `/api/authoring/documents/queries/profile` | `{offset?,limit?}` | 文档档案字段 |
| `/api/authoring/documents/queries/references` | `{offset?,limit?}` | `identity,asset,referenceCount` |
| `/api/authoring/documents/queries/referrers` | `{identity?,target?,offset?,limit?}` | 指定身份的真实引用方 |
| `/api/authoring/documents/queries/reference-curves` | 与 referrers 相同 | 引用目标的曲线 |
| `/api/authoring/documents/queries/project` | 首页 `{offset?,limit?,editingView?}`；后续页 `{snapshot,offset,limit?}` | 文档所属工程条目；回执带 `snapshot`，后续页只带它、不再带 `editingView`，宿主从同一份快照切片。宿主只留最近 8 份快照，失效时报错，需从首页重读 |
| `/api/authoring/documents/queries/blackboards` | `{offset?,limit?}` | `identity,graphId,id,key,type,category` |
| `/api/authoring/documents/queries/elements` | `{inputContext?,editingView?}` | 图锚点、状态转移、轨道、片段、标记、输入节点和黑板的正式模板及存储形状；图模板带 `role/seed/ownership`，`value` 与已读入图同为展开模型；`state` 为状态机新状态模板，`flowOutputs` 列出带执行出口列表的节点成员及其元素形状 |

场景方案使用同一组文档查询，documentPath 为其 Scenarios 相对路径；类型和元素由输入方案来源读取，不要求能力根。

`inputContext` 为 `{kind:"document"}`、`{kind:"timeline",timeline}` 或 `{kind:"scene",scene:{path,revision},actor}`。场景上下文携带已发布包的相对路径与修订，不能以 Unity 场景资产路径代替。能力文档、独立图、独立 Timeline 与场景方案均沿同一元素模板创建输入；场景内新增第二份方案也必须提交该上下文。

新节点先按实际 `type` 请求默认配置；编辑后将当前未保存配置传回同一个 `queries/type`，不能为了查询字段而先保存。字段包含正式 `serializedMemberPath`、存储 `shape`、`readOnly`、`optional`、`allowedValues`、`pickerKind/pickerOwnerField/objectType`、`visibleWhenField/visibleWhenValue`、`choices` 和 `references`；计算字段为 `computed:true`，不写回。存储形状成员带 `authoring`（`fieldId,displayName,authoringVisible,readOnly,allowedValues,optional,graphTargets`），`graphTargets` 非空的成员是专属图槽位（目标 `role/ownership/ownerBinding/seed`），检查器按槽位提供打开、新建与可选时的移除，其余只显示作者可见的成员；组合节点步骤的中断策略可选值随所属组合节点给出。

`elements` 提供 `anchors/transition/tracks/clips/marker/previewInput/blackboard`；轨道和片段模板带 `kind/clrType/value/shape/structureMembers`，`structureMembers` 是由时间轴结构编辑、不作为普通字段的成员。输入节点类型、按键成员路径和各值类型成员从 `previewInput` 取。

整体 `availability.available=true` 不等于端口可用。例如宏输入节点缺少所属 Subgraph 上下文时，HTTP 仍为 200，`fields` 可读，但 `ports` 为 `{availability:{available:false,reason},errors:[...]}`，没有 `hasMore/items`。端口可用时才是 `{availability:{available:true,reason:null},hasMore,items,...}`。UI 保留该原因并在上下文补齐后重查，不能把它显示成“此节点没有端口”。

### 保存、编译与采用

`editingView.writes` 包含新建、修改和删除的文档。新建和修改发送完整文件，已存在的文档带读取时的 `expectedRevision`。`reads` 登记已打开文档的修订，提交事务按该修订核对磁盘。当前文档无修改时，可以通过读修订直接编译。`documents/apply` 接收 `{editingView,preview?,job?}`。可选 `preview` 为 `{requestId,liveId,projectParameters,channels}`，项目参数由适配解释。可选 `job` 为 `{playerBuildId?,creation:{requestId,projectParameters,width?,height?}}`。`creation` 与作业选项接口的请求体一致，省略构建时由宿主选定。宿主确认只改了输入后，用已保存的输入修订提交作业。包含技能内容的保存沿编译和 Player 采用流程执行。

| 保存结果 | 必须处理的回执 |
| --- | --- |
| 文档编译成功 | HTTP 200，`saved:true,compilationState:"succeeded",content,documents,compilation,preview`。`compilation` 含 `compilationKey,sourceRevision,artifactReceiptPath,artifactReused` |
| 仅输入闭包修改／场景方案 | HTTP 200，`saved:true,compilationState:"not-required",content,documents,inputs,preview,job` |
| 写盘前作者格式拒绝 | HTTP 400 或 422，`saved:false,stage:"source-rejected",compilationState:"not-started",content:null,documents:[]`，附 `diagnostic` 或 `error` |
| 写盘后输入方案读取拒绝 | HTTP 422，`saved:true,stage:"source-rejected",compilationState:"not-required",content,documents`，附 `diagnostic` 或 `error` |
| 写盘后编译失败 | HTTP 422，`saved:true,compilationState:"failed",content,documents`。`stage` 为 `compilation-failed`、`compilation-rejected`、`node-compilation` 或 `compilation-diagnostics`，分别携带进程输出、拒绝原因、节点身份或编译诊断报告 |
| 编译成功后运行不可用 | HTTP 422，`saved:true,stage:"runtime-unavailable",compilationState:"succeeded",runtimeState:"unavailable",content,documents,compilation,error` |
| 修订冲突 | HTTP 409，`code:"authoring-conflict"`。修订冲突含 `saved:false` 与 `documentConflicts:[{documentPath,expectedRevision,actualRevision}]`。路径相对于工作区，磁盘文档缺失时实际修订为空字符串。网页采用已确认的删除，关闭无草稿的文档，并从后续保存的读修订中移除。仍有草稿的文档保留在工作台中 |

`documents[].files` 返回本次写入的文档原文，包括宿主因接口修改而更新的调用方。当前文档写入后，`content.files` 提供网页投影。当前文档仅以读修订参与编译时，`content` 为 `null`。网页在 `saved:true` 时接收已保存修订，同时按回执阶段显示具体失败原因。

内容刷新回执单独使用 `stage=accepted/adopted/failed/unavailable`，并提供 `statusPath`；通过 `GET /api/preview/refreshes/{id}` 继续读取原请求。只有实际载入 ACK 为 applied 才为 adopted。切换文档、场景或所选 Player 后，页面继续按原请求读取回执，结果只更新发起保存的文档。自动提交录制需要本次保存的文档、场景和 Player 仍处于原选择。作业提交后，原文档按作业 ID 从公共作业目录显示封存状态和原始失败原因。在同一保存上下文中录制成功时，工作台自动打开该档案。只改输入时，宿主用本次保存的输入修订载入和提交作业。准备或提交作业失败时，`jobError` 保留原因，`saved` 仍对应实际文档写入。包含技能内容时，网页等待 Player 采用新场景包，再以该场景包准备封存。

作者库写入由工作区根目录的 `.transaction.lock` 串行。Unity Editor 与 Host 同时保存时后到者等待，锁等待超过 30 秒报错。引用、私有图与 Timeline 的新增删除应放在同一次 `editingView` 中提交。若提交日志已写入而文件仍无法替换，保存及随后的读取返回 `503 authoring-commit-pending`，消息指出待提交的文件。文件可写后，首次读写会在原事务锁内补完保存，再给出完整的作者视图。

独立宿主在保存更新后的 Timeline 时，按片段与标记的引用身份读取同一文档内的 `graphs/<id>.json`。片段需要 `TimelineBody` 图，标记需要 `TimelineTrigger` 图。目标缺失、文件身份不符或角色不匹配时，保存返回 HTTP 400，指出文档、引用位置和目标图，整次写入不落盘。改绑或移除引用后，可在同一次保存中删除旧图。快预览用同一规则从当前作者视图解析目标图。

独立宿主的作者图投影可携带 `entryAuthoring`。其 `nodeType` 描述入口节点类型，普通图的 `addContract` 给出新增入口的默认执行合同，Timeline 图使用 `null` 表示固定入口。新增普通图入口时，网页在同一次编辑中写入 `EntryDeclarations`、对应节点及布局。预览继续按当前编辑视图里的声明选择入口。普通图的已选入口被移除后，快预览选择声明列表的首项。

支持通用图文档的宿主使用创建类型 `macro` 创建共享子图，文件继续保存在 `Graphs/<目录>/graph.json`，根数据声明 `m_ContentDomain = "macro"` 和 `Ownership = "Shared"`。调用节点的 `m_Subgraph` 引用被调用图的 `AuthoringId`。类型查询返回调用端口，节点字段查询返回可用共享目标及随引用保存的参数默认值，文档投影的 `relations` 声明可打开的目标文档。创建目录的 `graphParameters` 声明两组成员与可用值类型，草稿接收这些成员中的 `{name,type}`，为每个参数生成稳定身份。共享子图的图投影用 `macroInterface` 返回现有值参数和支持的类型。保存接口使用 `PUT /api/authoring/documents/macro-interface`，请求包含 `editingView`、`documentPath`、`inputs` 和 `outputs`。保留参数提交 `{id,name,type}`，新增参数提交 `{name,type}`。宿主在作者库的同一事务中核对修订，检查图内锚点与调用节点之间的连线，提交子图和实际需要更新默认值的调用方。所有受影响的文档随正常保存回执返回。独立宿主的快预览从所选入口图或 Timeline 所用图出发，把传递引用的子图和变量声明纳入同一个作者快照。

`AuthoringMacroInterfaces` 提供创建表单、图的 `macroInterface` 投影和参数提交。`AuthoringSharedGraphs` 把候选及其关联默认值附到原调用节点字段，并为同一字段响应声明隐藏的 `_inputPortValues` 元数据。网页选择候选时一并提交引用和参数默认值。参数提交、普通保存和换绑都经过 `AuthoringDocumentService`。候选查询和保存事务读取同一套宿主端口声明。新增或换绑调用时检查共享身份、调用循环、领域、默认值和调用节点所连的端口。保留引用的稿件只检查本次新建或改接的调用连线。输入值需要符合当前接口。连接或默认值无效返回 HTTP 400，磁盘修订保持原样。

独立宿主在作者类型目录声明 `features.sharedGraphReferrers`。对共享子图调用 `POST /api/authoring/documents/queries/referrers?documentPath=…`，提交该子图的 `identity` 和当前 `editingView`，即可取得各调用方的文档、文件、节点身份及引用字段位置。节点字段查询从同一编辑视图读取共享子图调用关系。能沿调用回到当前共享子图的候选带有 `conflict`，查看器显示原因并禁止选择。作者库持写锁核对本次提交后的作者视图。普通图、共享子图或 Timeline 图新增或改绑调用时，目标必须仍为共享子图，且调用不能成环。删除或变更共享身份时，仍有调用的目标不能移除。失败返回 HTTP 400 并指出调用节点。调用节点可以先保存，之后再选择目标。变量声明的删除也通过同一个保存入口检查实际引用。

独立宿主和 3C 宿主的图投影随 `relations` 返回去重后的 `dependencyReads`，每项包含 `documentPath` 和 `revision`。这些修订来自本次图投影读取的共享子图与当前图的变量声明。编辑视图已有相应草稿时，使用草稿的 `expectedRevision`。网页在同一 `documents/changes` 请求中跟踪这些修订，按原图投影、字段和黑板交互读取更新。同一 Timeline 的多张图共用一份变量声明时，只登记该文档一次。

## Live 生命周期、载入与控制

| 方法与路径 | 请求／参数 | 响应或用途 |
| --- | --- | --- |
| `GET /api/preview/live` | 无 | `LivePlayer[]` |
| `POST /api/preview/live` | `{requestId,playerBuildId,width,height}` | 实际 Live；启动进程不代表 hello、内容载入或画面就绪 |
| `GET /api/preview/live/{id}` | 无 | `LivePlayer`，含 `identity,previewTarget,latestSample` |
| `POST /api/preview/live/{id}/load` | `{commandId,content,channels,executionMode:"interactive",quality?}` | 命令阶段和真实 ACK；quality 默认 75 |
| `POST /api/preview/live/{id}/commands` | 下表命令 | `stage,commandId,ack` |
| `GET /api/preview/live/{id}/commands/{commandId}` | 无 | 原命令回执；不因等待超时生成另一条命令 |
| `POST /api/preview/live/{id}/stop` | `{}` | 结束进程后的 Live；区别于内容控制命令 stop |
| `POST /api/preview/live/{id}/swap` | `{playerBuildId}` | 使用正式新版本替换该 Live，返回实际状态 |
| `POST /api/preview/players/code-updates` | `{requestId,playerBuildId}` | `state=created/unchanged/rejected`、新 `buildId`、父版本及拒绝原因；创建版本不等于已 swap |
| `GET /api/preview/live/{id}/captures/{name}` | capture ACK 返回的名称 | 明确请求产生的 PNG |
| `WS /api/preview/live/{id}/view` | 同源连接 | 文本状态／回执与二进制画面；可发送正式控制命令 |

Host 在启动进程时确认 `LivePlayer.purpose`。交互会话为 `interactive`，封存作业的播放器为 `recording`，快预览的播放器为 `quick`。诊断通过会话列表读取三种用途。网页的播放器菜单和自动连接使用交互会话。

Load 的 `content` 是二选一：

```json
{"kind":"scene","scene":"<来源 path>","revision":"<场景 revision>","source":{"kind":"local","lastSdkFrame":240,"players":[{"actorId":"<实际角色>","inputPlanRoot":"<实际方案路径>","inputPlanRevision":"<输入修订>","schemeIndex":0}]}}
```

```json
{"kind":"timeline","package":"<来源 content.package>","revision":"<来源 content.revision>","timeline":"<来源 content.timeline>"}
```

场景 source 还支持 `{kind:"replay",path,revision}`、`{kind:"recording",runId,revision}` 和交互设备 `{kind:"device",lastSdkFrame}`。使用目录实际返回的来源和修订，不能凭显示名拼路径。交互载入使用 `PlayerLoadRequest`，批量录制使用 `StartPlayerJobRequest`。两种请求见[网页请求类型](web/src/api/playerRecords.ts)。

`LivePlayer.identity` 提供真实 `liveProtocol/observationProtocol/executionModes/channels/imageEncoding/running`。未收到 hello 时协议可以为 null，不能由构建名称推断支持。`previewTarget` 来自实际 Load 采用，包含 `loadCommandId/playerBuildId/content/channels`；本地按钮状态不能替代它。

| 命令 `type` | 必需载荷及语义 |
| --- | --- |
| `play/pause/stop/capture` | `commandId` |
| `step` | `commandId,count` |
| `seek` | `commandId,position:{hostFrame:"目标键"}`；手工数字和 Host 提供的目标均走此入口，由原 Host 按实际采用内容解析为运行端位置 |
| `pick` | `commandId,x,y`；命中结果按 `PlayerPick` 回执读取 |
| `camera` | `mode:"orbit"或"game"`，可带 `focusActorId,reset,yaw,pitch,zoom,panX,panY`，沿现有相机控制合同发送 |
| `input` | 完整 `InputCommand`：`keys,mouseDx,mouseDy,mouseButtons,scroll,x,y,lx,ly,rx,ry,lt,rt,padButtons` |
| `stream` | `enabled`，可选 `quality,maxFps` |
| `surface` | `commandId,surfaceHandle,surfaceBytes,width,height`；桌面壳建好共享画面区并把句柄复制进播放器进程后由网页发送，句柄 0 撤下 |

命令阶段为 `sent/submitted/applied/rejected/not-applied`。HTTP 成功及 submitted 只表明已提交；UI 使用实际 ACK 的 `ok/error/content/clock/playerBuildId` 确认结果。状态还区分 Player 的 `idle/loading/paused/playing/stepping/seeking/failed`，不能与进程 `starting/running/exited` 混为一个枚举。

### 时钟与画面身份

实时采样与档案使用同一公共 `PreviewFrameSource`，完整字段见下文公共合同表；执行身份取 `execution`，载入和画面分别保留 `loadCommandId/sequence`，内容保留正式 `content` 及绑定修订。实际位置、秒数和显示名取 `clock.position.hostFrame/seconds/positionDisplayName`；请求位置独立保存在 `clock.requestedPosition`。网页不解读运行端时钟种类或换算帧率。

`Live/status.player.transport` 为可空 `PreviewTransportAction[]`，每项 `{action,available,reason,target}`，`target` 可为 null 或 `{hostFrame}`。旧运行端未提供资格时，Host 保留实际状态和来源，返回 `transport=null` 与明确 `transportUnavailableReason`，不能补造数组或阻断其它实例目录；网页显示原原因并禁用控制。数组存在时，`seek` 描述任意位置定位资格，`first/previous/next/last` 的目标由 Host 按原规则提供，`play/pause/step` 同样使用实际状态的资格。网页不从时钟种类推断；上一帧、首末帧只使用正式目标，下一帧仍发原 `step,count:1`。纯 Timeline 不制造角色或 Quantum CRC。

画面 WS 文本消息为 `status/frames/ack/pick/error/extension`；状态和专用扩展保留 `rawJson`。二进制消息格式为 `[4字节 little-endian 元数据长度][UTF-8 JSON]`，元数据含 `hostFrame,source,width,height,flipY,worldToClip`，不带像素。像素在桌面壳（`BTSMTL.WebWorkbench.Shell`）的共享画面区：64 字节头（宽、高、帧槽数、槽头长）加 3 个帧槽，每槽 256 字节槽头（槽序号、采集与写完时刻）加宽×高×4 RGBA；网页按 `source.sequence` 找槽，读完再核对槽序号未被覆盖。普通浏览器没有共享画面区，不显示实时画面；按请求的截图用 `capture`。直接复用 `openViewer` 与 `shell/sharedSurface.ts`，不能在浏览器消费 Native Player 的内部二进制头。

HTTP Live 与 WS `status.live` 共用同一完整读取器，均解码 `player.source/transport`、`latestSample` 与实际内容／绑定身份；Live 顶层没有 `rawJson`，原状态文本位于 `player.rawJson`。HTTP 和 WS 的 ACK 也共用读取器，保留 Host 的 `clock/content/source/hostFrame/rawJson`，允许正式空值，不在客户端重建帧号或原始记录。文本与视频均在原 `openViewer` 边界解码；协议字段缺失会清除当前时钟、目标与画面并进入已有错误记录，不继续显示旧样本为当前成功结果。

新 Load 后清除旧画面；接收图像时核对该图自身的 Load、Player build、内容／绑定修订及对应时钟。图片角标显示图片自身采样，不借另一次状态消息的帧号。只有同一 WS 帧消息的 source 与共享画面区里同 `sequence` 且读后未被覆盖的帧槽能组成同次画面。

自动载入按 `LivePlayer.previewTarget.content` 判断是否已经采用所选场景。回跳重建期间 `player.source` 可以暂时为空，场景仍属于原 Load；图像接收仍核对实际采样身份。

状态、画面和命令通过同一来源比较：执行身份、构建／Editor程序集、Load、内容、文档／绑定及场景／输入修订均参与；实际时钟和采样序号各自保留，不把连续采样误作新 Load。来源改变、画面连接关闭或新 Load 开始时清除旧时钟、定位目标、回执和画面；旧来源状态及迟到回执不得关联新目标。既有 HTTP 列表刷新只在 WS 尚未打开时供同一选中执行初始化状态，不增轮询或第二次取图。最后命令保留完整原回执；submitted 后到达的同 commandId WS ACK 更新同一条记录，仍需核对实际内容与来源。

## 正式作业与档案

| 方法与路径 | 请求／用途 | 响应合同 |
| --- | --- | --- |
| `POST /api/preview/player-jobs/creation-options` | `{requestId,projectParameters,width?,height?}`，可用查询参数 `playerBuildId` 指定构建 | `requestId,playerBuildId,projectParameters,outputDirectory,width,height,quality,channels,mode,frameRangeBasis` |
| `POST /api/preview/player-jobs` | 完整 `StartPlayerJobRequest` | `PlayerJobReceipt`，包含原请求、job/build 身份、stage 和 `statusPath` |
| `GET /api/preview/player-jobs` | 作业列表与队列情况 | `capacity,concurrency,queued,archiveCacheCapacity,items` |
| `GET /api/preview/player-jobs/{id}` | 当前作业及可用档案 | `{receipt,archive}` |
| `POST /api/preview/player-jobs/{id}/cancel` | `{}` | `{jobId,cancellationRequested,jobStage,reason}`；发出取消不等于已结束 |
| `GET /api/preview/player-jobs/{id}/archive` | 档案摘要（`IPreviewArchive.Archive`） | `PreviewArchiveDigest`：`jobId,inputMode,frameCount,rawJson`；网页只读取前三项，`rawJson` 为项目原清单 |
| `GET /api/preview/player-jobs/{id}/files/{path}` | 清单内的原文件路径 | 原文件正文 |
| `GET /api/preview/player-jobs/{id}/summary` | 档案概况 | `PlayerSummary`，含实际帧范围、场景／输入／内容修订、通道可用性和可定位的首张画面序号 `firstImageFrameIndex` |

作业请求包含 `requestId,playerBuildId,projectParameters,outputDirectory,width,height,quality,channels,mode`。新作业使用 `real`。构建需同时具备 `preview-player.json` 和清单指定的播放器程序，才进入播放器列表和默认录制候选。创建选项使用显式构建或最新可用构建。目录里没有可用构建时，默认请求返回 409。显式指定的构建未安装完整时返回 404。未提供画面尺寸时使用 1280×720。适配器的 `CreationParameters` 解释项目参数，并通过 `PlayerJobParameters.DefaultChannels` 指定默认录制通道。网页用返回的构建、尺寸、项目参数、通道和目录提交作业，重试沿用同一次选择。`ResolveOutputDirectory` 返回符合项目约定的本机绝对目录，录制载入、档案复用和快预览发布使用这一约定。请求、Live、构建和档案身份分别保存。

宿主在发出录制载入命令前核对 Player 实际声明的观察协议、执行方式和本次请求的通道。请求 `images` 时，Player 需声明 `image/jpeg`。只采集逻辑等数据的作业可以使用无图像编码的 Player。出现能力差异时，作业进入 `unavailable`，回执给出具体缺项。

`projectParameters` 在新建作业时必填。回看读取封存作业回执及其原档案。早期回执缺少该字段时，查询仍按回执指向的归档读取，响应沿用字段缺失的状态。

工作台优先复用空闲 Player。达到适配器的 `PoolLimit` 之前，服务把已测得的 Player 峰值工作集字节数交给 `CanStartAdditionalPlayer`，由项目宿主决定是否允许并行增加一个进程。

作业先原子写入包含请求及受理进程的回执，再进入队列。同一 `requestId` 以原参数提交时读取原回执，参数变化时返回 409。按 `statusPath` 查询 `queued` 和 `running`。完成后的回执保留 `completed`、`failed`、`cancelled`、`rejected` 或 `unavailable`。重开工作台时，若原进程已退出且回执仍在排队或运行，查询显示 `interrupted`。如果旧回执的进程信息缺失或当前 Host 无法核对，显示 `unconfirmed`，保留既有回执与载入结果。两种情况下都可以用新作业身份重录。可回看的帧来自已经封存的档案。

网页在提交前保留完整请求，直到收到受理回执。连接中断后的手动确认和页面重开均提交同一个 `requestId` 与原参数。收到回执后，网页以该作业身份写入回看地址。

新建运行或保存后生成的录制，自动打开时使用 `firstImageFrameIndex` 定位首张已录画面。这个值是从 0 起的归档帧序号。宿主给出 `null` 时，从第一个逻辑帧回看。指定了 URL 中 `frame` 的回看仍定位该实际帧，画面按所选帧读取。

档案下表全部为 GET。范围参数为 `firstFrame,lastFrame,offset?,limit?`；范围使用 Host 的原帧键，不是网页列表索引。网页原样提交十进制文本，由原 Host 绑定到其实际帧范围；不转换为 SDK 帧或另建范围协议。分页 `limit` 默认 128。各通道结构直接使用 playerRecords 中对应读取器；不得假设所有结果都有同一分页外壳。

| 完整路径 | 参数／返回用途 |
| --- | --- |
| `/api/preview/player-jobs/{id}/frames` | `offset?,limit?`；`Page<HostFrame>` |
| `/api/preview/player-jobs/{id}/observations` | 范围参数；含帧、sections、路线、几何、原始值及 availability 的统一面板读取 |
| `/api/preview/player-jobs/{id}/geometry` | 静态世界、角色形状和几何布局 |
| `/api/preview/player-jobs/{id}/source-map` | `offset?,limit?`；原来源记录 |
| `/api/preview/player-jobs/{id}/programs` | `offset?,limit?`；实际程序与修订 |
| `/api/preview/player-jobs/{id}/events` | `offset?,limit?,actorId?`；原事件 |
| `/api/preview/player-jobs/{id}/route/frames` | 范围参数；图／状态／Timeline 路线、节点发生、边与端口 |
| `/api/preview/player-jobs/{id}/ports` | 范围参数；原端口采样 |
| `/api/preview/player-jobs/{id}/physics` | 范围参数；原物理记录 |
| `/api/preview/player-jobs/{id}/logic` | 范围参数；逻辑身体、FP 原值和 CRC |
| `/api/preview/player-jobs/{id}/pose-layout` | 骨架、父子关系、角色 roster、坐标与单位 |
| `/api/preview/player-jobs/{id}/presentation` | 范围参数，可加 `rosterIndex?`；实际表现姿态 |
| `/api/preview/player-jobs/{id}/camera` | 范围参数；实际相机 |
| `/api/preview/player-jobs/{id}/input` | 范围参数；实际采用输入及日程修订 |
| `/api/preview/player-jobs/{id}/unavailable` | 范围参数；正式缺失原因 |
| `/api/preview/player-jobs/{id}/curves` | `offset?,limit?`；可读曲线目录 |
| `/api/preview/player-jobs/{id}/curves/samples` | `curveId` 与范围参数；所选曲线原采样 |
| `/api/preview/player-jobs/{id}/frame-images` | 范围参数；实际图像索引、原 SDK 帧及表现采样身份 |
| `/api/preview/player-jobs/{id}/frame-images/{imageIndex}/metadata` | 指定 JPEG 的元数据 |
| `/api/preview/player-jobs/{id}/frame-images/{imageIndex}` | 指定实际图像的字节；`imageIndex` 不等于 SDK 帧 |
| `/api/preview/player-jobs/{id}/images/{sdkFrame}/metadata` | 明确捕获的 PNG 元数据 |
| `/api/preview/player-jobs/{id}/images/{sdkFrame}` | 明确捕获的 PNG 字节；没有捕获则保留不可用结果 |

观察通道为 `logic,bones,camera,physics,graph,stateMachine,timeline,blackboard,ports,input,images`。`available=false`、`complete=false` 和空数组含义不同；按原 `reason` 展示，不能以静态默认值或其它帧补齐。检查器同时消费摘要与当前帧的 availability，同一缺项原因只列一次。通用 sections 是宿主提供的显示名、字段和来源定位，前端无需为每种内部运行值新增硬编码页签。

画面通道能力取同一 Summary。明确捕获的图片沿原 `/images/{宿主帧键}/metadata` 查询实际可用性和原因，不解析项目清单的 captures 或 SDK 成员来猜画面是否存在；仅 metadata.available 为 true 时再取字节。Editor 的原画面构建号可以为 null，真实执行身份仍来自 Summary／Source。

封存连播中同时读取一张 JPEG。浏览器保留上一张实际画面及其来源帧，读取完成后再跟进最新游标。停播和手动定位以所选记录为准，档案缺图时显示该帧的实际缺失原因。切换或退出档案时结束图像请求并释放缓存。

JPEG 的来源 SDK 帧与当前分页帧一致时，叠加使用分页中的姿态和相机，并按实际表现序号及相机实例关联。来源 SDK 帧与分页帧不同时，读取 JPEG 指定的来源帧。Gizmos 按已绘制的采样投影。封存回看期间暂停构建与实时会话列表的定时刷新，退出回看后恢复。

档案游标使用通用帧的 `hostFrame/seconds`，总时长使用实际首末帧秒数之差；通过既有 `/frames` 按需读取首末各一条，复用同一时间基准，不从项目清单反算。通用帧的 `source` 可按正式合同为 null，几何接触 `kind` 使用宿主给出的文本分类。截图就绪标记的帧号与可选一致性值也直接取当前通用帧；缺少项目逻辑通道不阻止已完成绘制的面板报告就绪。

档案来源和摘要使用 [PreviewObservationContracts.cs](Contracts/PreviewObservationContracts.cs) 的公共合同，JSON 字段采用 camelCase：

| 公共类型 | 字段与消费要求 |
| --- | --- |
| `PreviewExecutionIdentity` | `kind?,identity?,playerBuildId?,editorAssemblyMvid?`；四项均明确可为 null。旧档案未记录的执行类型／身份显示不可用，原因由 Host 的 availability 提供；不得以作业号、构建号或默认 kind 推导。保留现代记录的真实 Player／Editor 身份，不为 Editor 制造构建 ID。 |
| `PreviewPosition` | `hostFrame`；原 Host 查询／定位 key。命令与采样使用同一形状，不包含原生时钟 kind 或另一套 request。路线与输入缓存按正式记录序号排序，历史路线按实际 seconds 截止，不用查询 key 做整数运算。 |
| `PreviewTransportAction` | `action,available,reason,target?`；target 明确可为 null，资格和前后／首末目标由原 Host 提供。 |
| `PreviewClock` | `position,seconds,positionDisplayName,requestedPosition?,fields`；请求位置与实际位置分开，显示字段直接取 Host，seconds 使用所属真实时间轴。 |
| `PreviewContentIdentity` | `kind,revision,documentId?,contentIdentity?,contentRevision?,bindingRevision?`；除前两项外均可为 null，实际内容和绑定修订随来源保留。 |
| `PreviewFrameSource` | `execution,contentRevision,sceneRevision?,inputSource?,inputRevision?,clock,loadCommandId?,sequence?,content?`；问号项明确可为 null。独立 Timeline 没有场景修订或 Quantum 输入来源时保留 null，不猜方案或场景身份；未记录不补身份。 |
| `PreviewSummary` | 原摘要字段保留，原 `playerBuildId` 改为必填 `execution`；构建 ID 从 `execution.playerBuildId` 读取。 |

曲线按 `source.clock.seconds` 排序和定位；嵌入作者 Timeline 时，按当前通用帧的真实秒数与作者游标对齐，不再用 SDK 帧差和 tickRate 换算。采样帧号和名称取 `source.clock.position.hostFrame`、`positionDisplayName`，项目时钟附加信息显示 `clock.fields`。档案上下文保留原 Summary，范围和帧数只从它读取；档案网格／吸附使用 Summary 的可空 `frameStepSeconds`，不从项目清单或平均 FPS 推算。

`/input` 每条记录的 `inputTimeSeconds` 为正式方案时间，开始前为 null；页级 `inputTimeOriginSeconds` 是输入零点在档案中的实际秒数，`inputTimeStepSeconds` 是原时钟提供的样本步长。旧缺实际生效边界时三项为 null，原因取页级 `inputTimeUnavailableReason`。输入观察仍须匹配角色、方案路径、修订和 scheme；时间不能代替关联。定位沿既有 `seekTime(origin+方案秒)` 查实际帧记录，最后只发送原宿主帧键；显示和输入持续区间只用正式时间／步长，连续区间按原缓存记录序号判定，不做 SDK 算术。方案开始前不制造零秒样本，但已知真实零点时仍可定位后续方案位置。

上述公共来源、实时控制与通道范围尚未完成运行采用检查；已部署的旧形状不会在前端兼容解码。

图与 Timeline 运行叠加使用完整 `ExecutionCall`：`actorId,programId,programRevision,invocationPath,parentInvocationPath,actionId,executionGeneration,invocationGeneration,parentInvocationGeneration,playbackId`。Timeline 还区分 Logic／Presentation 域；多个实际调用需要明确选择，固定后缺失当前记录不借另一实例。`loopIteration` 为可空的真实记录，不按事件出现次数估算。作者图实例路径与实际运行路径分别保留，不能裁后缀匹配父调用。

## 动画资源与宿主扩展

| 方法与路径 | 参数／请求 | 响应 |
| --- | --- | --- |
| `GET /api/resources/animations` | Host 配置 AnimationLibrary。刷新可在 `If-None-Match` 中携带上次取得的 ETag | `AnimationLibrary` 正式清单与清单 ETag。修订相同返回 304 |
| `GET /api/resources/animations/file/{hash}` | 清单实际哈希；先读取清单 | glb，支持 Range 和 ETag |

Project 按清单中的 `resource.identity` 组织和打开素材。地址的 `resource` 与 `time` 选择检查器要绘制的素材身份和秒数。作者字段的可用引用仍取宿主目录。

发布新版时，先写入按内容 SHA256 寻址的 GLB，再替换清单。浏览器用清单 ETag 更新 Project 和检查器，GLB 请求使用清单的 `sha256`。Host 的目录和下载入口共用文件校验。相同文件路径、长度及时间戳沿用已核对的摘要，文件变动时重新计算。响应发送实际通过校验的文件。复用文件名导致旧摘要与当前字节不一致时，旧版本请求返回 422。

宿主扩展的 HTTP 接口与 Live 命令由宿主自行登记和记录，不进入本表。网页扩展在宿主构建时经 `BTSMTL_WORKBENCH_EXTENSIONS` 组合，入口模块默认导出 `WorkbenchExtension`（停靠面板、画面工具），只经 `@btsmtl/workbench`（[src/sdk.ts](web/src/sdk.ts)）使用工作台。通过源码包的 `web/tsconfig.extension.json` 取得 SDK 的 TypeScript 配置，运行和构建步骤见[网页扩展示例](README.md#接入网页扩展)。扩展命令走同一个 Live `/commands`（`playerService.hostCommand`），回执附加字段原样保留给扩展解析；Player 状态附加字段在 `rawJson` 中。

`WS /api/preview/live/{id}/player?token=...` 是 Native Player 的回连入口，供宿主启动的 Player 使用，UI 使用 `/view`，不持有或转发该 token。

## 错误、取消与当前能力边界

公共异常响应为 `{error}`：格式或参数错误 HTTP 400，找不到文件／身份 404，状态或修订冲突 409，其它宿主异常 500。作者严格读取／编译可返回前述 422，含 `code/message/errors` 或保存分支回执。动画资源缺失为 409、清单无效为 422、未知资源版本为 404；保留其具体 `code/message`。

字段／端口部分不可用可能仍是 HTTP 200；运行、刷新和作业也有各自业务拒绝阶段。UI 不能只看 HTTP 2xx。客户端 [http.ts](web/src/api/http.ts) 保留 `ApiError.status/reason/raw/path`；切换文档和查询上下文时取消旧只读请求，原命令结果未确认则按原 commandId 重查。

作者文档创建能力由文档类型目录的 `features.documentCreation` 声明。独立宿主和项目宿主共用 `MapAuthoringCreationApi` 注册 `creation-options/create`。创建返回含根文件、身份和关联变量声明的草稿，正式落盘走同一次编辑视图保存。显示名及内容修改也走同一编辑视图和文档保存。独立 Timeline、图、曲线与 Profile 的根文件删除也走该事务，并随所属图删除变量文档。带入口图的文档目录删除走 `documents/delete`，由所属适配检查外部引用、运行授予与共享内容。修改显示名不会移动目录，当前没有目录移动或复制协议。场景输入方案使用同一文档读写与输入方案接口，其可查询内容由实际合同提供。新增操作先补对应正式接口及类型，网页不维护另一套作者规则。

当前项目预览使用 Player 作业、档案 HTTP 读取和 Live WebSocket；没有供本前端调用的旧 `/api/preview/runs/*` 控制或 SSE 流。运行控制不由网页自行解释技能节点实现。

## 通用网页依赖检查

构建守护的 `BTSMTL_WORKBENCH_REGISTERED_ROUTE` 从工作台 C# 的 `Map*` 与 `MapGroup` 收集正式路径，检查网页 `/api/` 字面量和模板前缀；`BTSMTL_WORKBENCH_DECLARED_FIELD` 从两个核心包的声明收集 `m_` 成员，再检查去除注释后的 TS/TSX 语法节点。项目扩展目录不在通用网页扫描范围，通用源码不能用专有接口或字段绕开适配。开发仓库的执行条件见[构建守护](README.md#构建守护)。
