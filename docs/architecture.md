# Web 引擎架构

sts2-web 在浏览器中运行《Slay the Spire 2》v0.114.0 的单人规则。游戏状态由转译的 C# 模型持有，Preact 负责界面与输入，PixiJS、Spine 和 Web Audio 负责画面与声音。部署产物是静态文件，每个浏览器源独立保存进度。

## 产品范围与模块

Standard、Blitz 和 Dread 共用铁甲战士、静默猎手、故障机器人、储君、亡灵契约师和愚者六个角色。开局使用全解锁内容池，战绩、图鉴统计、偏好与 Dread 连胜使用本地档案。Blitz 有线性路线和专属商店，Dread 使用固定进阶、领域规则与可选的角色轮换。多人、每日挑战、自定义模式、Mod、手柄及键位重绑定均在当前产品范围之外。

| 层 | 输入与职责 | 实现 |
|---|---|---|
| 原作参考层 | 从 Linux 安装目录读取 PCK 和程序集，生成带指纹的原包索引、反编译 C# 和 Godot 资源文本 | [参考层工具](../tools/pipeline/source) |
| 转译规则 | 从游戏与 SmartFormat 源码生成模型、命令、地图、战斗、存档 DTO 和外部类型声明 | [cs2ts](../tools/cs2ts) · [生成代码](../packages/core/src/gen) |
| 运行时与启动 | 提供 .NET 和 Godot 基础 API、游戏初始化、新局、继续与放弃存档 | [运行时](../packages/core/src/rt) · [宿主适配](../packages/core/src/overrides.ts) · [单人入口](../packages/core/src/shell.ts) |
| 场景与媒体 | 生成布局、场景绘制项、着色器、Spine 索引、纹理、图集、字体、音频及语言表 | [场景提取](../tools/pipeline/scenes) · [媒体提取](../tools/pipeline/assets) · [资源目录](../assets) |
| 浏览器宿主 | 将规则请求接到当前房间、交互状态机、渲染器、音频与存储 | [局内装配](../packages/app/src/bridge.ts) · [房间](../packages/app/src/rooms) · [战斗](../packages/app/src/combat) · [界面](../packages/app/src/ui) |

## C# 转译与执行模型

ILSpy 从 `sts2.dll` 和 `SmartFormat.dll` 生成 C#。cs2ts 使用 .NET 9 SDK 中的 Roslyn，将两套源码和安装包中的依赖程序集载入同一次语义编译。发射器按已解析的类型、方法和重载生成 TypeScript，将枚举、接口和类按类别及继承深度排列在 `sts2.ts` 中。类型名扁平化，重名使用后缀区分。外部类型以完整限定名交给 `$.ext` 解析，按需生成的兼容桩在 `stubs.ts` 中。[编译入口](../tools/cs2ts/Program.cs) · [类型映射](../tools/cs2ts/Ctx.cs) · [外部类型桩](../tools/cs2ts/Stubs.cs)

- **构造和静态初始化**。实例分配与构造重载分开，发射为 `new C().$ctor_C(...)`。字段初始化由 `$fi_C()` 执行，结构体零值和默认值分别由 `$zero_C()` 和 `$default()` 提供。发射器读取程序集的 `beforefieldinit` 标记，区分静态字段惰性初始化与静态构造函数的触发时机。
- **调用与控制流**。重载分配独立的目标名，如 `Name$1` 和 `Name$Type_Type`。`ref/out` 参数通过共享的 `{v}` 盒回写。发射器处理空条件访问、可空运算、模式匹配、元组、LINQ 查询与无符号截断，跨段 `goto` 转为状态机。整数除法向零截断，`decimal` 运算经数值辅助函数处理。JS 对象形式的结构体仍有引用语义，依赖结构体独立副本的代码需要在复制点处理。[表达式](../tools/cs2ts/EmitExpr.cs) · [语句](../tools/cs2ts/EmitStmt.cs)
- **协程与信号**。`async` 方法和迭代器转成生成器，由 `$.async` 和 `$.seq` 驱动。等待已完成的 Task 会在当前调用栈继续，未完成的任务在完成、异常或取消时恢复。房间和动画可以等待帧、计时器、信号和 Tween 的完成，离场时释放订阅并取消所属等待。[Task 调度](../packages/core/src/rt/task.ts) · [Tween](../packages/core/src/rt/tween.ts)
- **BCL、反射与文本**。运行时提供集合、枚举器、LINQ、泛型类型标记、委托、异常、正则和 JSON。发射器为原作读取的特性与相应字段、属性生成反射元数据，保留集合元素类型和序列化名称。JSON 层据此还原模型和带转换器的属性。SmartFormat 使用原作的语言表与格式化逻辑，界面将颜色、图标等 BBCode 渲染为富文本。[反射与元数据](../tools/cs2ts/Emitter.cs) · [JSON](../packages/core/src/rt/json.ts) · [富文本](../packages/app/src/ui/richtext.tsx)

### 64 位整数与确定性随机流

`Int64` 和 `UInt64` 的宽运算使用 `bigint`，经 `BigInt.asIntN(64, …)` 或 `BigInt.asUintN(64, …)` 保留原作的有符号解释、溢出和移位语义。运行时类型为 `bigint | number`，安全整数范围内的结果可表示为 `number`，供集合下标等接口使用。超出安全范围的值在 JSON 快照中以带类型标记的十进制字符串保存，读回时恢复为 `bigint`。[整数运算](../packages/core/src/rt/int64.ts) · [序列化](../packages/core/src/rt/json.ts)

v0.114 的种子哈希对 UTF-8 字节执行 `XxHash64`。原作的命名随机流从局种子和流名派生各自的状态，地图生成与章节选择分别消费对应的随机流。继续游戏时，随机数生成器从序列化状态恢复。规则测试使用 Linux 原版 DLL 的输出核对开局序列、跨存档的后续取值、尾部不足一个字的随机字节和战斗检查点的二进制读回。[XxHash64](../packages/core/src/rt/xxhash64.ts) · [原版随机序列对照](../packages/core/test/run-rng.test.ts)

## Godot 节点与浏览器状态机

原作的 `Core/Nodes` 控制器依赖 Godot 场景树的节点所有权、输入传播、绘制顺序和逐帧信号。浏览器分别以 DOM 事件、Preact 组件、Pixi 显示树和 Web Audio 实例提供这些能力。把整套控制器直接转译，会同时引入一套需要模拟的场景树生命周期。因此节点控制器按职责在 Web 端实现，保留规则调用的成员、返回值、等待和取消语义。像 `EpochComparer` 这样放在节点目录中的纯排序逻辑仍直接转译。

`shell.ts` 初始化规则、恢复局状态，`flow.ts` 装配当前局。桥接层安装规则访问的单例及房间变体。手牌、出牌队列、瞄准和牌堆选择使用独立的交互状态机，鼠标和触屏共享动作语义。奖励、商店、事件与营火把玩家选择交还规则层，规则负责费用、伤害、牌堆、奖励与地图进度。房间销毁时撤销其单例、监听、循环声和未完成交互。无头规则测试走 `TestMode`，普通浏览器入口走带场景节点和演出等待的单人分支。[运行流程](../packages/app/src/flow.ts) · [桥接装配](../packages/app/src/bridge.ts) · [战斗状态机](../packages/app/src/combat)

v0.114.0 的节点边界有 **692 个外部成员签名**，包含原包命名空间的 `Sts2` 和 `sts2` 两种拼写，重载独立计数。生成桩可以提供惰性子节点或默认返回值，因此方法存在本身不足以证明画面、状态或等待正确。契约账本把每个签名关联到原作声明、调用点和接手依据，并检查普通入口中的接收对象及其变体。

| 核验方式 | 签名分布 |
|---|---|
| 成组核验，共 372 项 | 原包资源路径 160，节点枚举 38，调用均在产品范围外 87，运行时注册的特效工厂 87 |
| 逐项认领，共 320 项 | Web 实现 275，上层替代 27，单人范围外 15，原作在对应条件下无需动作 3 |

这组数字的分母是规则跨入节点层的成员。PCK 资源、其他外部成员和类型分别有自己的清单与待查基线。[节点分组](../tools/policy/node-groups.json) · [逐项契约](../tools/policy/node-reviews.json) · [接收对象与变体检查](../tools/web-checks/node-receivers.mjs)

## 场景、材质与战场绘制

**场景编译。** 提取器解析 `.tscn`、外部资源和 `.tres` 子资源，展开实例化子场景。绘制项按原作顺序存储，带根节点局部坐标系中的二维仿射矩阵、Control 锚点与偏移、可见性、颜色调制、Z 序和混合模式。节点路径与尺寸另行保存，供挂点、嵌套布局及脚本定位。Pixi 按绘制表重建纹理、色块、骨骼和发射器，支持加法、反向减法、乘法及按最近裁剪节点生成的遮罩。手牌锚点和命中框也从场景生成。战斗背景按原作的背景资源和 RNG 选层。[场景导出](../tools/pipeline/scenes/scenes.py) · [场景绘制](../packages/app/src/render/scene.ts) · [生成的战斗布局](../packages/app/src/combat/gen)

图像按原作资源路径解析。资源表和图集分页索引记录纹理区域、裁剪前尺寸与裁剪偏移，使 DOM 卡面与 Pixi 精灵能按相同尺寸定位。图集缺帧时先查模型对应的独立贴图，再按资源类别取占位图。[资源解析](../packages/app/src/assets.ts)

**CPU 粒子。** `CPUParticles2D` 与带 `ParticleProcessMaterial` 的 `GPUParticles2D` 共用参数化发射器。提取器预采样曲线与颜色渐变。运行时积分发射方向、速度、重力、线性和径向加速度、阻尼、旋转与缩放，支持色相变化、爆发、预热、单次发射和图集序列帧。每个发射器用一个四边形批次提交绘制。移动拖尾可在世界坐标中保留已发射粒子。湍流、轨道速度与子发射器在模拟范围之外。[粒子模拟](../packages/app/src/render/particles.ts)

**Godot Shader → GLSL ES 3.00。** 提取层保存场景引用的 ShaderMaterial、内联源码、VisualShader 生成的着色器及参数。Web 翻译器映射 Godot 内建变量、varying、`INSTANCE_CUSTOM`、时间、图集 UV 和重复寻址，并处理预乘 Alpha。纹理精灵、粒子和带材质的 `ColorRect` 均可使用着色器。首次读取屏幕纹理时复制当前画布已有内容，后续读取复用副本，`BackBufferCopy` 可触发重新复制。副本覆盖整个渲染目标，显式读取屏幕 mip 层仍有限制。加载器在主渲染器的 WebGL2 上编译并链接程序，按需调整整数字面量的浮点类型与比较表达式，缓存成功的变体。全部变体失败的绘制项跳过。v0.114.0 导出的 **89/89** 份着色器通过这项编译检查。[翻译与批次](../packages/app/src/render/canvas.ts) · [VisualShader 提取](../tools/pipeline/scenes/visual_shader.py) · [编译检查](../tools/e2e/shaders.mjs)

**Spine 与布局。** 战场按玩家、宠物和敌人排布，使用遭遇场景的 `Marker2D` 槽位、镜头缩放和偏移适配屏幕。粒子和精灵随身体移动，按场景指定的前后关系绘制。插槽挂件按骨骼绘制顺序渲染，带专属材质的附件复用 Spine 计算的顶点与 UV，由独立批次绘制。主轨和附加轨道可分别控制身体、眼睛、手臂与受击反应。纯精灵生物使用场景绘制项。通用场景渲染支持已提取的动画轨道与显式接入的动画事件，嵌套裁剪和 Godot 灯光不在通用绘制表的覆盖范围内。[战场](../packages/app/src/render/stage.ts) · [Spine 索引](../tools/pipeline/scenes/spine_index.py) · [插槽材质](../packages/app/src/render/slotmats.ts)

场景以实例路径保存每个 SpineBoneNode 的所属骨架及中间父变换。Follow 在骨架的 Y 向下坐标系重建旋转与正尺度。Drive 在动画更新后，把场景控件的变换写入最近的 SpineSprite，再求解约束。槽内子骨架保留独立的骨骼名称空间。挂载的卡面与粒子在角色画布中绘制。姿态切换时，命中框、准星与血条宽度按根 `%Bounds` 和原作缩放比例更新，特效瞄准点取根 `%CenterPos`。意图读取当前 BoundsContainer 的 `IntentPos`，容器顶部的纵坐标随 Visuals.Scale.X 缩放。提取数据也保留各姿态自己的局部矩形。[挂点与驱动](../packages/app/src/render/spine-nodes.ts)

**帧调度与降级。** 粒子和材质时钟跟随 Pixi ticker。战斗界面订阅规则的状态变化，另以 4 Hz 刷新未产生通知的显示状态。桌面渲染像素比上限为 2，移动端为 1。主舞台识别 SwiftShader、llvmpipe 等软件 WebGL 时关闭 MSAA，以 0.5 倍分辨率和最高 30 FPS 渲染。移动端主舞台同样关闭 MSAA，桌面硬件渲染的抗锯齿选项在创建上下文时生效。[画质策略](../packages/app/src/render/quality.ts) · [界面调度](../packages/app/src/store.ts)

## FMOD 银行与 Web Audio

资源管线从银行提取采样，生成 Opus 和 MP3，并对相同音频去重。银行字符串表将 GUID 映射到事件路径，元数据解析器提取时间线、参数条件、多乐器与散布器、嵌套事件、音量自动化、循环区和量化切换。浏览器读取事件数据，以 Web Audio 调度声源、增益和参数变化。单次音效可随机选择采样、音量与音高。缺少事件数据时按名称匹配采样。[银行解析](../tools/pipeline/assets/fmod_bank.py) · [音频资源管线](../tools/pipeline/assets/audio.py) · [播放引擎](../packages/app/src/audio.ts)

主音量、音乐、音效和环境音各有总线。章节音乐随 `Progress` 等参数切换分轨，事件可暂时接管音乐，营火等环境音独立变化。怪物持有各自的循环播放实例，同名音效可独立停止。短音效缓存解码结果，长音乐分轨按需解码，移动端对指定音乐分轨使用 24 kHz 解码以限制 PCM 内存。Ogg 解码不可用时采用 MP3。该事件引擎支持按参数插值的音量自动化，音高与发送量自动化、FMOD DSP 效果器、快照闪避、3D 定位和非线性自动化曲线在实现范围之外。[局内音乐控制](../packages/app/src/bridge/audio.ts)

## 存档、一致性与恢复

规则以文件语义同步访问 `user://`，浏览器挂载时从 IndexedDB 的 `sts2fs` 读取文件至内存，后续写操作通过事务异步提交。主文件和完整的上一份 JSON 备份在同一事务中轮换。页面隐藏或退出时，系统将尚待提交的变更暂记到 localStorage 日志，下次挂载时重放。写入失败时界面显示提示。IndexedDB 不可用时，档案仅保留在当前页面的内存中。支持 Web Locks 的浏览器以同源独占锁限制一个写入页面。[虚拟文件系统](../packages/core/src/rt/godot.ts) · [存档适配](../packages/core/src/overrides.ts) · [写锁](../packages/app/src/saves.ts)

继续游戏时从 `SerializableRun` 重建规则和地图，进入最近保存的房间。启动读取区分缺失文件、主文件损坏但备份可用、主备均不可用。首次建档直接进入菜单。有可用备份时自动恢复，进度、设置或偏好无法恢复时显示对应的本地化错误提示。设置页导出的 JSON 备份包含各文件路径、内容和 SHA-256。导入检查格式、路径、重复条目与校验和，经确认后用单个事务替换文件集。两个在线站点使用各自来源的存储，下载与导入备份可跨站迁移。[继续游戏](../packages/core/src/shell.ts) · [备份格式](../packages/core/src/backup.ts) · [启动界面](../packages/app/src/main.tsx)
