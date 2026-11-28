# 开发、生成与发布

日常开发使用仓库内的规则、场景和媒体。升级游戏版本或修改生成器时，使用 Linux 游戏安装目录重建这些产物。引擎分层、数值精度与渲染能力见[架构文档](architecture.md)。

## 本地运行与构建

使用 Node.js 24 和 npm，从仓库根目录执行。

```bash
npm ci
npm run dev                      # 开发服务器 127.0.0.1:47173
npm test                         # Vitest 核心测试
npm run build                    # TypeScript 检查与生产包 packages/app/dist/
npm run preview -w @sts2/app     # 生产预览 127.0.0.1:47174
```

| 页面参数 | 作用 |
|---|---|
| `?seed=CONTINUE1` | 指定新局种子。未指定时由游戏生成 |
| `?lang=zhs` | 指定界面语言。默认读取已选语言，再按设备语言选择 |
| `?tutorials=off` | 关闭新手提示 |
| `?scene=scenes/rest_site/hive_rest_site.tscn` | 在开发服务器单独显示一个已转换的场景 |

控制台在开发服务器与生产构建中均可使用。按键、命令及其对本地档案的影响见[控制台手册](dev-console.md)。

## 静态发布

推送 `main` 或在 GitHub Actions 手动运行该分支的工作流时，构建作业执行 `npm ci` 和 `npm run bundle -w @sts2/app`，将 `packages/app/dist/` 上传为 `github-pages` 产物。GitHub Pages 直接发布它，Cloudflare 作业下载并解包同一份归档，以 Wrangler 部署为名为 `sts2-web` 的静态资源 Worker。规则测试、类型检查、浏览器回归与游戏资源生成在本地执行。[发布工作流](../.github/workflows/pages.yml)

| 仓库配置 | 值与用途 |
|---|---|
| GitHub Pages 的部署来源 | 选择 **GitHub Actions** |
| Actions 仓库变量 `CLOUDFLARE_ACCOUNT_ID` | 目标 Cloudflare 账户 ID。变量为空时，工作流跳过 Cloudflare 作业 |
| Actions 仓库密钥 `CLOUDFLARE_API_TOKEN` | 可在目标账户发布 Workers 的令牌。该账户需启用 `workers.dev` 子域名 |

## 从游戏本体生成 Web 产物

管线以 **Linux x86-64** 为生成环境。唯一游戏输入是仓库同级的 `../Slay the Spire 2/`。其中的 `release_info.json` 标识发行版本，`SlayTheSpire2.pck` 提供内容，`data_sts2_linuxbsd_x86_64/` 提供游戏及依赖程序集。环境提供 Python 3.11+、.NET 9 SDK、Node.js 24、npm、支持 libopus 与 libmp3lame 的 FFmpeg，以及可用 WebGL 的 Chromium。仓库随附 ILSpy 和 vgmstream，并校验工具指纹。[依赖、来源及许可](../tools/env/README.md)

安装目录与系统工具就绪后，以下命令可从空工作目录生成完整产物。

```bash
python3 -m venv tools/.venv
source tools/.venv/bin/activate
python -m pip install -r tools/env/requirements.txt
npm ci
./tools/port build
```

下表中的 `reference/`、`stage/`、`reports/`、`history/` 都在仓库的 `_work/port/` 下。Chromium 使用其他文件名时，通过 `CHROME` 指定可执行文件。

| 命令 | 输入、输出与作用 |
|---|---|
| `./tools/port reference` | 校验发行信息、程序集和 PCK 指纹，解包并反编译。原作 C#、Godot 文本、全包资源索引和类型表分别在 `reference/csharp/`、`reference/godot/`、`reference/index/` |
| `./tools/port inspect <路径> …` | 接受相对于 `reference/` 的一个或多个文件。对 `.cs` 输出带行号的成员与调用参考，对 `.tscn` 展开场景树 |
| `./tools/port check` | 生成或复用经过指纹核验的候选，在隔离的普通客户端中运行检查，并逐文件比较仓库产物。覆盖检查失败或产物有差异时返回非零 |
| `./tools/port build` | 执行同样的检查，通过后替换 `assets/`、`packages/core/src/gen/` 和 `packages/app/src/combat/gen/`。发布目录前再次校验内容，并用文件锁和事务日志保护替换过程 |
| `check --compare <inventory.json>` 或 `build --compare <inventory.json>` | 与指定版本快照对比，结果写入 `reports/changes.json`。省略参数时使用本机最近一次不同的成功快照 |

**跨版本升级。** 保留当前版本的 `history/<版本与指纹>/inventory.json`，在同级安装目录放入目标版本，运行 `./tools/port check --compare <旧版本快照路径>`。查看原包类型、外部调用和资源差异，结合 `reports/products.json` 区分生成数据变化与需要修改的 Web 接入。转译语义改在 `tools/cs2ts/` 或 `packages/core/src/rt/`，新的资源格式与场景节点改在对应提取器，Web 交互改在宿主。核对契约后用 `./tools/port build` 写入正式生成目录，再用 `./tools/port check` 确认仓库与候选一致。[命令入口](../tools/port) · [候选生成](../tools/pipeline/generate.py) · [发布事务](../tools/pipeline/checks/publish.py)

## 契约与基线维护

清单来自 PCK 的全部条目、DLL 类型表，以及 Roslyn 分析和发射器使用的外部成员。Web 反向检查扫描 TS、TSX 和 CSS 的静态场景、图片、图集、Spine、材质及着色器路径，解析原包的 `.import` 与 `.remap`。可识别的动态拼接单列。节点发现兼容 `Core.Nodes` 上级命名空间的大小写差异，登记时保留原始全名和重载签名。[清单生成](../tools/pipeline/checks/coverage.py) · [节点核验](../tools/pipeline/checks/node_members.py)

| Git 中的策略文件 | 维护内容 |
|---|---|
| [bindings.json](../tools/policy/bindings.json) | 具体外部调用的接手位置与依据，可按调用对象限定范围，并校验原作及资源指纹 |
| [spine-bindings.json](../tools/policy/spine-bindings.json) | 32 个 MegaSpine 调用签名的接手位置、源码和调用点指纹 |
| [node-reviews.json](../tools/policy/node-reviews.json) | 逐签名登记 Web 实现、上层替代、单人范围外或确认无需动作的理由与证据文件 |
| [node-groups.json](../tools/policy/node-groups.json) | 成组核验及人工决定的数量和证据指纹 |
| [node-variant-baseline.json](../tools/policy/node-variant-baseline.json) | Web 子类变体与实际接收对象的结构指纹 |
| [pending-groups.json](../tools/policy/pending-groups.json) | 仍待核实的成员、类型、资源和动态路径，按组保存数量与指纹 |

**归类依据。** `web` 定位实际接收对象与实现，`replacement` 指向完成同一职责的上层入口。`outside` 说明原作调用条件与产品范围，`noop` 列明原作在该分支确实无需动作的依据。`todo` 独立记录尚待核实的项。原作方法、调用条件、资源依赖或 Web 变体改变时，先核对受影响的签名和消费位置，再更新相应基线。

**定位差异。** `stage/reports/rules.json` 保存原作声明、调用者与源码指纹。`reports/node-members.json` 按签名汇总原作调用与各场景的接收对象，`node-variants.json` 展开父类、Web 变体与原生方法，`nodes.json` 保存浏览器实际观察到的单例、属性和注册结果。`reports/coverage.json` 列出各项归属和待查明细。审核 `*.proposed.json` 时，对照这些明细确认改变的原因与范围，再修改 `tools/policy/` 中对应的记录。

**骨架与姿态门禁。** `./tools/port check` 递归展开生物场景，按实例路径核对骨架归属、Drive 父变换及 C# 动画图引用的 BoundsContainer。门禁用同级安装目录中的 Linux 游戏程序和 Spine 扩展在独立临时配置目录无窗口采样。原生引擎也按 C# 的节点路径解析每个姿态使用的边界与标记。浏览器在相同动画和物理零时刻比较骨骼、可见网格外框和 Follow 矩阵。战斗测试实际切换姿态，检查命中框、准星、意图、瞄准点、血条与画布的绘制顺序。原作采样保存在本地 `reports/spine-geometry.json`。[原作盘点与采样](../tools/pipeline/checks/spine.py) · [骨架对照](../tools/web-checks/spine-geometry.mjs) · [战斗控件](../tools/web-checks/creature-bounds.mjs)

## 测试速查

### 核心测试

`npm test` 运行 [packages/core/test](../packages/core/test) 下的 Vitest 用例。单独运行一个文件可用 `npm run test -w @sts2/core -- test/run-rng.test.ts`。

| 功能 | 测试文件 |
|---|---|
| 启动、开局与整幕推进 | `boot.test.ts`、`run.test.ts`、`act.test.ts` |
| 战斗结算与随机流 | `combat.test.ts`、`run-rng.test.ts` |
| BCL、正则和帧动画 | `bcl.test.ts`、`regex.test.ts`、`tween.test.ts` |
| 文件轮换、模型序列化和备份校验 | `save.test.ts`、`backup.test.ts` |
| 语言选择、描述格式化与 Dread 提示 | `locale.test.ts`、`text.test.ts`、`portrait-loc.test.ts` |
| 移动设备识别与渲染像素比 | `mobile-rendering.test.ts` |

### 浏览器测试

下表列出 [tools/e2e](../tools/e2e) 下的可执行脚本。生产预览默认端口为 47174，开发服务器为 47173。`URL` 指定目标入口，`CHROME` 指定 Chromium。多数普通流程可对生产预览运行。直接导入源码模块、访问开发钩子或使用单场景入口的脚本需要开发服务器。触屏模式和命令行参数按各脚本定义。

```bash
export CHROME=/usr/bin/chromium
URL=http://127.0.0.1:47174/ node tools/e2e/continue.mjs
URL=http://127.0.0.1:47174/ TOUCH=1 node tools/e2e/combat-selection.mjs
URL=http://127.0.0.1:47173/ node tools/e2e/shaders.mjs
```

| 功能 | 脚本 |
|---|---|
| 整局、内容覆盖、种子与地图 | `play.mjs`、`coverage.mjs`、`unseeded-run.mjs`、`map-travel.mjs` |
| 三模式、解锁、连胜、顶栏与菜单 | `mobile-modes.mjs`、`unlock-all.mjs`、`dread-record.mjs`、`topbar-room-icons.mjs`、`patchnotes.mjs`、`console.mjs` |
| 出牌、命中、队列、选牌与触屏 | `first-combat-hand.mjs`、`aim.mjs`、`touch.mjs`、`combat-queue-cases.mjs`、`combat-selection.mjs`、`combat-hover-end.mjs` |
| 角色、怪物与战斗表现 | `combat-characters.mjs`、`fool-combat.mjs`、`combat-outcomes.mjs`、`creature-presentation.mjs`、`crab-battle.mjs`、`kin-boss.mjs`、`sculptor-vfx.mjs` |
| 事件、房间、商店与药水 | `room-outcomes.mjs`、`room-selection.mjs`、`event-combat.mjs`、`crystal-sphere.mjs`、`merchant-potion.mjs`、`lords-parasol.mjs`、`potion-reward-queue.mjs` |
| 存档、恢复与退出 | `continue.mjs`、`battleworn-restore.mjs`、`save-backups.mjs`、`save-reliability.mjs`、`startup-save-error.mjs` |
| 音频事件、解码与播放生命周期 | `audio.mjs`、`audio-formats.mjs`、`audio-retry.mjs`、`sleeping-loops.mjs`、`room-music.mjs` |
| 着色器、场景、上下文及性能 | `shaders.mjs`、`scene-shots.mjs`、`screens.mjs`、`webgl-contexts.mjs`、`perf.mjs` |

管线在候选目录中另行检查手写代码对生成规则的引用、FMOD 事件解析、核心测试、生产构建、着色器编译和节点契约。日志与逐文件差异在 `_work/port/reports/`。查询指定音频事件及参数时可单独运行 `node tools/web-checks/fmod_events.mjs event:/sfx/ambience/act1_ambience`。[门禁入口](../tools/pipeline/checks/runtime.py)
