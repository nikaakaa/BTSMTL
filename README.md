# BTSMTL 编排与项目玩法源码

本仓库提供通用编排、领域合同、独立玩法算法、共享基础与冷数据编码。BTSMTL 安排 Skill／FSM、Timeline 和 EventGraph 的执行顺序；宿主提供状态内存、数值类型、数学策略和领域扩展，接收编排输出。Quantum 原生玩法及 Unity 表现装配由宿主项目持有。

| 包 | 负责什么 |
| --- | --- |
| `com.btsmtl.foundation` | 编排与宿主共用的中立基础：身份与稳定哈希、数值合同与 Float32 实现、曲线、录制状态和编译期值生成，不依赖 Unity 引擎与任何宿主 |
| `com.btsmtl` | 唯一泛型编排执行器、通用图编译层、整数 Timeline、图与黑板作者工具、EventGraph 和诊断 |
| `com.thirdperson.gameplay.contracts` | 领域扩展身份、版本、端口、只读参数与枚举 |
| `com.thirdperson.gameplay` | 独立运动算法、攻击几何、玩法配置及仍在清理的旧冷合同 |
| `com.thirdperson.shared` | 项目玩法与表现共用的角色身份、动画与控制 trace、性能合同、表现请求和 Luban 基础读写，依赖 Foundation |
| `com.thirdperson.numerics.quantum` | Quantum 宿主的 FP 数学策略、编排与图数值方案（`FPOrchestrationNumerics`、`FPGraphNumerics`）、作者数值转换和时间采样边界 |
| `com.thirdperson.memorypack` | 从原成员生成按需使用的外部冷数据编码；`Graphs` 程序集提供正式 Float32 图入口 |

例如一次攻击由 BTSMTL 安排何时发起和结束，Quantum 领域扩展读取当前 Frame，处理攻击查询、命中与属性效果；表现请求交给 Unity 宿主消费。编排时间使用整数 Tick 与 Q48.16 整数进度、倍率和余数；黑板值、比较与曲线采样值由宿主通过泛型和数学策略决定。旧 FPGameplay／Float32 完整玩法执行器、Snapshot 包和服务器权威产品已直接删除。

## 网页工作台

独立网页工作台可以新建 BTSMTL 图、共享子图和 Timeline，为普通图添加命名执行入口，设置子图、片段图和节点的黑板变量引用，并保存作者文档。内置 Float32 运行时执行普通图入口及 Timeline 的片段图和标记图，执行结果可跨文档定位到实际采用的子图和节点。仓库提供可编辑、可运行的对照示例。安装 .NET 10 SDK、Node.js 22.12 或更新版本及 PowerShell 7 后即可启动。项目可接入自己的节点、发布和 Player。启动、示例操作和独立源码包导出见[工作台说明](Tools/BTSMTL.WebWorkbench/README.md)。

## Unity 接入

仓库与 `3C` 放在同一父目录。3C 客户端的 `Packages/manifest.json` 显式安装以下本地包：

```json
"com.btsmtl": "file:../../../../../BTSMTL/Packages/com.btsmtl",
"com.btsmtl.foundation": "file:../../../../../BTSMTL/Packages/com.btsmtl.foundation",
"com.thirdperson.gameplay": "file:../../../../../BTSMTL/Packages/com.thirdperson.gameplay",
"com.thirdperson.gameplay.contracts": "file:../../../../../BTSMTL/Packages/com.thirdperson.gameplay.contracts",
"com.thirdperson.memorypack": "file:../../../../../BTSMTL/Packages/com.thirdperson.memorypack",
"com.thirdperson.numerics.quantum": "file:../../../../../BTSMTL/Packages/com.thirdperson.numerics.quantum",
"com.thirdperson.shared": "file:../../../../../BTSMTL/Packages/com.thirdperson.shared"
```

Unity 通过各包原有 asmdef 编译同一份源码。3C 的 Assets 中不保留副本；3C 持有角色资产、技能作者文档、Workbench 角色装配、表现和产品发布入口。

`com.btsmtl/Preview` 提供 Unity 预览的连接、播放控制、按面板尺寸采集画面和检查点框架。项目通过 `IPreviewProjectAdapter` 提供载入、单步、输入、提交帧与存读档，沿原游戏执行器输出实际观察。默认组件状态与可选 Animancer8 模块的恢复能力、限制和自检步骤见[预览播放器接入 skill](.agents/skills/btsmtl-preview/SKILL.md)。源码接入不代替项目实际构建、采用和恢复自检。

`com.btsmtl` 的编排、编译与诊断以 Foundation 为中立数据基础，不反向依赖项目 Gameplay。Unity 图作者接入原 FlowCanvas／NodeCanvas；`BTSMTL.Preview` 使用 Unity 引擎 API，可选 Animancer 模块另引用 `Kybernetik.Animancer`，基础预览模块不要求安装它。包清单的必需依赖仍为 Foundation 与 Unity 官方包。

诊断只定义编排自身的图、状态机、Timeline、黑板与数值通道，另留一个中立的 `Host` 通道；宿主事件经 `RuntimeHostTraceKinds.Register(编号, 名称, 采集级别)` 登记，编号写入预览事件文件，只追加不复用。预览事件文件为 Version 12、每条 600 字节，播放来源包含调用方播放 ID 与调用元素身份。依赖守护 `BTSMTL_NO_GAMEPLAY_SDK` 禁止 BTSMTL 程序集引用任何 `ThirdPerson*` 程序集或 `com.thirdperson.*` 包。Gameplay、领域合同、Quantum 数学与 MemoryPack 单向引用 BTSMTL；BTSMTL 不引用这些宿主实现。Photon Quantum SDK 由使用 Quantum 的宿主提供。包级依赖解除与全部作者外围通过依赖守护分别检查。

## 通用图子图与分组

`BtsmtlMacroGraph` 是通用事件图与领域图（如技能图）共用的子图资产，声明稳定身份、宿主准入、参数接口、输入／输出锚点及局部变量。`BtsmtlMacroCallNode`（JSON 字段 `m_Subgraph`）引用共享资产，或引用由所属图拥有的私有子图；`Compilation/Graphs/BtsmtlMacroCompilation` 按调用位置展开参数与调用帧，宿主继续确认节点和输入可用。共享子图的角色历史值可由调用方显式传入、接回并保存。

领域经 `BtsmtlMacroHost` 子类声明准入，并可覆盖节点 Inspector、值输入、节点菜单与创建时锚点。作者通过 `ConfigureInterface` 及同一接口事务修改参数和调用端口；接口未变时不改写，事务只标脏实际写入的图，调用方资产不被连带改写。3C 的技能作者 JSON、离线编译和运行资产发布由项目维护。共享引用单独保存被调用图，私有子图随所属根重建和退役。`ConfigureCanvasGroups` 整体配置名称、范围、颜色及自动包围，分组随导出生成保存，只影响编辑画布。

## Timeline 作者编辑与预览

`Compilation/Analysis/OrchestrationStaticQuery` 从正式语义操作、连线、来源与内容引用读取状态绑定、条件读取、Clip 状态提供者和嵌套 Timeline 调用点；领域经 `IOrchestrationStateKeyDeclarations` 声明自己的状态键。`OrchestrationStateTransitionWindows` 计算状态转移的可走时段，`TimelineStaticChain` 结合输入成立区间和逐条运行数据假设推导状态路线及并行分支，不执行作者图，不保存另一份作者配置。状态转移使用正式 `Priority → Order → SourcePortId → IdentityId` 比较器和发布身份表；跨状态的持续行为由作者的并行结构表达。

Timeline 窗口是唯一预览入口，提供快速／真实两档。输入轨支持持续值的按下与松开、脉冲请求及录制导入；具名输入方案按入口所属内容与 Timeline 作者身份归属，可与资产一起提交。并排路线显示每次播放、循环圈和并行分支；编辑时间轴跟随选定的那次播放。输入提示区分有因果依据的“接上”和仅有读取关系的“相关”。

快速档由 `TimelineAssetPreviewHost` 持有独立 `PreviewSceneStage`、准备内容和游标；`ITimelineAssetPreviewProvider` 提供配置、专用场景、输入元数据和真实会话入口，`ITimelineAssetPreviewInstance` 装配领域，`ITimelineDomainPreview` 消费同一时刻全部生效播放的正式目标采样。框架不解释领域计算。真实档沿宿主的正式会话接收相同输入日程，窗口内提供播放、定位、运行值和显式内容应用。切档先释放原候选与 Stage，异步准备归本次取消令牌所有。

真实路线使用正式状态进入／退出及 `StateTransitionSelected`，播放按状态激活、执行代次、实例、分支和纪元归属。两档画面均叠加在原编辑时间轴；真实时间换算只读对应播放的逐 Tick 游标，停顿吸附写明原因，缺记录时拒绝定位与编辑。Clip／TreeClip 移动和裁剪沿原 `ITimelineTimeRangePreview` 提交，一手势一 Undo，完整候选采用后替换结果。输入或作者内容改变后，旧真实结果标为过期，重演并匹配版本后才与快速路线比较。

嵌套子视图挂在调用轨道下，默认收起，父视图只读；双击调用 Clip 或子视图进入原 Timeline，面包屑返回时恢复选中、滚动、缩放和展开状态。静态查询写明调用偏移、播放模式和寿命，不能确定时刻的调用交给真实会话确认；真实归属只用记录中的父播放 ID 和调用元素身份。快速档把可确定的嵌套贡献交给同一领域扩展。当前编译闭包拒绝递归引用，视图也在重复路径处截止展开。

## 普通 .NET 接入

`BTSMTL.sln` 装配 Foundation、Shared、编排合同、运行时、诊断与通用编译层、整数 Timeline、Luban、黑板默认配置与两个生成工具；Unity asmdef 与普通 .NET 工程编译同一份实现。这些编排工程不需要 Photon DLL。正式 solution 构建先执行依赖守护，源码或引用方向违规时直接失败。

```powershell
try {
    dotnet build BTSMTL.sln --disable-build-servers /nr:false /p:UseSharedCompilation=false
} finally {
    dotnet build-server shutdown
}
```

需要编排的宿主引用 `Projects/BTSMTL.Orchestration.Runtime`，需要整数 Timeline 再引用 `Projects/ThirdPersonSimulation.Timeline`（程序集名 `BTSMTL.Timeline.Runtime`）。Quantum 宿主另引用数值策略和所需独立领域算法，并通过 `QuantumDeterministicPath` 提供官方 DLL。

运行档案查询引用 `Projects/BTSMTL.Diagnostics/BTSMTL.Diagnostics.csproj`。它编译原诊断合同、存储、归档、`RuntimeCaptureFileReader` 与 `RuntimeTraceBinaryCodec`，与 Unity 使用同一 `btsmtl.runtime-trace/12` 文件格式；Unity Profiler 标记只在 Unity 中编译。宿主直接读取真实事件，不复制二进制解析器。定点诊断值经 `DebugValueSnapshot.FromFP*` 保存原始 `long`，由对应 `ReadFP*` 取回；向网页投影时将这些原始整数写为十进制字符串，显示文本由原快照生成。

作者工具引用 `Projects/BTSMTL.Compilation`，将通用语义操作、常量、连线和状态声明编译为 `OrchestrationGraphContent`。该程序集不引用 Unity、Gameplay、Quantum 或 MemoryPack。宿主经 `BtsmtlOrchestrationCompilationDomain` 提供领域状态规则、扩展内容编码与 ActionInstance 黑板扩展，数值转换经 `IBtsmtlOrchestrationNumericLowering` 提供。Unity 资产读取、技能根和参数重编计划仍由宿主作者前端负责。

宿主提供输入、逻辑时间、内容和 roster 绑定，唯一执行器读写宿主提供的候选区段，由宿主采用或丢弃。历史、保存与恢复继续归实际后端；Quantum 使用 SDK Frame。动画、场景、声音和资源解析归 Unity 接入。编排与领域源码编译成功不代表产品入口、内容发布和实际运行已验收。

## 宿主接入推进：普通插头与 Job／Burst

推进入口只有一份：`OrchestrationExecutionCursor<TValue, TNumerics, THost>` 读取程序、状态布局、草稿与 Timeline 的连续内存视图。`TNumerics : IOrchestrationNumerics<TValue>` 是数值方案，以 `TValue` 为单位提供运算、赋值、布尔与身份读取及时间换算，标量和向量只在方案内部出现；BTSMTL 提供 `Float32OrchestrationNumerics`，Quantum 数值包提供 `FPOrchestrationNumerics`。`THost : IOrchestrationHost<TValue>` 是结构体执行环境，合并值存储、扩展调用、Timeline 派发、片段退出与诊断回调，调用上下文由插头自己持有。工作台 Trace 不在游标内：`OrchestrationWorkbenchDiagnosticStorage` 经 `BindTraceInvocationScope`、`ReadTraceContext`、`ReadExecutionOwner`、`ReadPortOverrideAddress`、`TrySelectExecutionOwner(ref cursor, ...)` 读取游标。宿主决定线程、Job、Burst 与内存来源，BTSMTL 不提供调度或原生容器。Burst 只是可选插法：普通插头也可由宿主自有线程并行推进，每路推进各持草稿、诊断存储与 Timeline 调度实例，共享的扩展对象推进时不得写自身状态。

普通插头（托管扩展照常实现 `IOrchestrationExtension`）：

1. 准备期：`new OrchestrationProgram<TValue>(content)` 生成程序镜像；`OrchestrationExtensionBindings.Prepare(...)` 绑定扩展；`new OrchestrationExecutionScratchMemory<TValue>(OrchestrationExecutionScratchLayout.Prepare(program.View, executionCapacity.State, programIndex, tickCapacity.CursorOutputs))` 按同一正式帧池容量准备草稿，停止访问位图只覆盖本程序所有者可能使用的帧区间；需要 Trace 或值观察时另建 `OrchestrationWorkbenchDiagnosticStorage<TValue>`。
2. 推进：`var host = new ManagedOrchestrationHost<TValue, TContext, TStorage, TDiagnostics>(in context, diagnostics, bindings, timelineDispatcher);`，`host.CreateCursor<TNumerics>(OrchestrationStateBinding.BindCandidate(layout, memory), program.View, scratch.View, frameSlot, characterSlots, in input, identities)`。`TStorage` 决定状态区段中值的读写格式（例如 Quantum 位压缩存储）；诊断用 `default(OrchestrationProductDiagnostics<TValue>)`，采集时用 `new OrchestrationWorkbenchDiagnostics<TValue>(storage)`，两者以类型在编译期区分。Timeline 推进 `cursor.AdvanceTimeline(in invocation, in time, in stop, captureContext, out traceContext)` 只在工作台诊断下 `captureContext` 才有内容。
3. 失败：推进路径只抛固定文字，捕获后用 `OrchestrationExecutionErrorFormatter.Describe(exception, in scratch.Error, graphId, revision)` 组织原信息。

Job／Burst 宿主：

1. 准备期仍用上面的托管类生成内容，把 `OrchestrationProgram.Image`、`OrchestrationPreparedStateLayout.Image`、Timeline 内容镜像与工作区、身份序号复制到原生内存，草稿按 `SizeBytes` 分配并 `Initialize`。
2. 自写 `IOrchestrationHost<TValue>` 纯数据结构体，只持原生指针与纯值（区段位置用 `OrchestrationTimelineStateRegions`）；Timeline 派发转调 `OrchestrationTimelineDispatch<TValue, TContext, TTime, TClock>` 静态核心，逻辑采样转调 `TimelineRuntimeLogicSampling<...>.Invoke`，扩展由插头直接实现，不经托管扩展对象。
3. Job 内用 `new OrchestrationProgramView<TValue>(span)`、`OrchestrationStateBinding.BindCandidate<TValue>(new OrchestrationStateLayoutView(span), memory)`、`new OrchestrationExecutionScratch<TValue>(span)` 与 `new OrchestrationIdentityOrdinalView(...)` 构造游标后推进。数值目标须本身可被 Burst 编译：BTSMTL 的 Float32 受检查守护；Photon FP 读取可变静态查表，不能直接进入 Burst，使用它的宿主走普通插头。Float32 在 Burst 与托管下的逐位一致未保证。

`Tools/BurstCheck` 是检查专用实例（不是正式宿主），示范上述纯数据插头。解决方案构建传入 Unity 工程与 Editor 路径时自动执行，失败报告调用链与源码位置：

```powershell
dotnet build BTSMTL.sln --disable-build-servers /nr:false /p:UseSharedCompilation=false "/p:BurstCheckClientRoot=<Unity 工程根目录>" "/p:UnityEditorDataPath=<Unity Editor\Data>" "/p:BurstCheckTemp=<临时目录>" "/p:BurstCheckOutput=<输出目录>\"
```

`BurstCheckTemp` 必须提供：缺失时 bcl 的 TEMP 为空，在 `Path.GetTempPath` 抛"路径的形式不合法"，构建只报退出码。

## 图宿主入口

事件图与参数图经 `GraphRuntime<TNumerics, TContext>` 推进，`TNumerics : IGraphNumerics<TValue>` 在执行数值方案之上提供宿主值转换、状态布局，并在初始化时创建强类型实现 `HostedGraphRuntime<TValue, TNumerics, TContext>`；普通调用只经图级生命周期（准备、计算、采用、丢弃、重置、录制与恢复、失败状态），需要直接读写编排值时才用强类型档。`Float32GraphNumerics` 位于 BTSMTL.Graphs，`FPGraphNumerics` 位于 `ThirdPersonSimulation.QuantumNumerics.Graphs`。

两类输入互不替代：`TContext` 是扩展调用上下文，随 `Compute`／`Execute` 传给扩展；图输入每次经 `IGraphHostContext` 由宿主提供。

正式 Float32 入口在 `ThirdPersonSimulation.MemoryPack.Graphs`，内容编码固定为 MemoryPack：

```csharp
var runtime = new Float32GraphRuntime(graph,
    Float32GraphRuntime.CreatePublishedHostContract(graph, contractId, revision, updateEventId, scopes, domains, numericTarget));
runtime.Prepare(invocation, hostInputs);
runtime.Compute();
GraphExecutionResult result = runtime.Adopt();
```

需要扩展时用 `new Float32GraphRuntime<TContext>(graph, contract, extensions)`，`Compute(in context)` 传入扩展上下文。其它数值目标用 `new GraphRuntime<TNumerics, TContext>(new GraphRuntimeSetup(graph, contract, encoding, extensions))`，编码须支持该方案的 `TValue`。

## 源码位置与依赖

| 源码位置 | 内容 |
| --- | --- |
| `Packages/com.btsmtl/Runtime/Orchestration` | 泛型编排合同、执行器、区段布局与输出 |
| `Packages/com.btsmtl/Compilation` | Editor 通用语义合同、值端口、依赖目录、状态规则及图编译器，普通 .NET 工程同源 |
| `Packages/com.btsmtl/Scripts`、`Authoring`、`Graphs` | 基础值节点、作者字段合同、通用图作者与 Canvas 编译、宿主接入 |
| `Packages/com.btsmtl/Timeline` | 整数 Timeline 运行核心、Unity 作者对象与编辑器 |
| `Packages/com.thirdperson.gameplay/BlackboardConfiguration` | Luban 格式的黑板默认配置读取合同（程序集 `ThirdPersonSimulation.BlackboardConfiguration`），属于项目，不随 BTSMTL 分发 |
| `Packages/com.btsmtl/Diagnostics`、`Editor` | 编排诊断、编辑窗口和界面资源 |
| `Packages/com.thirdperson.gameplay.contracts/Runtime` | 领域扩展合同与参数 |
| `Packages/com.thirdperson.gameplay/Runtime/Movement` | 唯一的确定性运动算法 |
| `Packages/com.thirdperson.gameplay/Runtime/Simulation` | 留存的配置、发布合同及待收齐的旧宿主合同 |
| `Packages/com.thirdperson.gameplay/Runtime/Physics/BepuQueries` | 既有物理查询源码与许可 |
| `Packages/com.thirdperson.gameplay/Configuration` | Gameplay 配置合同、Reader 和对应生成输出 |
| `Packages/com.btsmtl.foundation/Runtime` | 中立基础类型：身份、哈希、数值、曲线、排序、录制状态与值生成特性 |
| `Packages/com.btsmtl.foundation/Analyzers` | 值生成器的 Unity 安装产物，源码在 `Tools/ValueGeneration.Generator` |
| `Packages/com.thirdperson.shared/Runtime` | 项目共享合同、性能合同及 Luban 基础库 |
| `Packages/com.thirdperson.numerics.quantum` | Quantum 宿主数值策略 |
| `Packages/com.thirdperson.memorypack` | 按需外部冷数据编码 |

黑板默认值随图编译写入编排内容，不另设生成工具。项目锁定的 Luban 版本、发布包校验与恢复脚本位于 `Tools/Luban`（`luban.lock.json`、`Restore-Luban.ps1`），供宿主配置生成与技能 schema 校验共用。3C 的 Gameplay 配置生成器位于宿主项目 `Tools/GameplayConfig/Generator`，由宿主正式脚本调用；它依赖玩法配置及 MemoryPack，属于宿主工具。

Unity 作者工具要求宿主提供 NodeCanvas、FlowCanvas、ParadoxNotion 与 Slate；其中图插件使用已适配 Shared 文本合同的版本。诊断采样注解由 Shared 的正式包依赖提供。Quantum 数学、运动算法和对应冷编码所需 Photon DLL 属于宿主侧依赖。

### 当前检查与未完成边界

独立网页工作台可由干净源码启动。依赖守护的 SDK-only 检查覆盖 SDK 的源码及引用方向，以及工作台路由和作者字段。完整解决方案编译、Unity 导入、技能与动画数据发布、Quantum 产品运行分别使用对应的构建与运行入口。

依赖守护位于 `Tools/DependencyGuard`，由 `Directory.Solution.targets` 接入正式构建，也可通过 `dotnet msbuild BTSMTL.sln /t:DependencyGuard /nr:false /p:UseSharedCompilation=false` 单独执行。守护规则和报告见[依赖守护说明](Tools/DependencyGuard/README.md)。详细路径、实际证据与历史成因维护在 3C 的 `docs/路径/编排与玩法分包.md`、`docs/路径/BTSMTL编排状态区段.md` 和 `docs/经验/BTSMTL跨仓库依赖方向.md`。

## 开发与检查边界

- 每份源码只有一个正式位置，不保留旧目录副本或备用读取路径。
- 移动源码和资源保留 `.meta` GUID，已有暂存与未暂存修改跟随原文件迁移。
- 构建关闭 build server 和共享编译，结束或失败立即执行 shutdown。
- 本次分包的源码、编译和 Unity 采用结果分别记录；包结构完成不能代替角色、战斗或联机验收。
