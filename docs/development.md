# 开发文档

架构与实现细节见[移植记录](sts2-web-port-plan.md)。

## 常用命令

推荐使用 Node.js 24 和自带的 npm。以下命令从仓库根目录执行。

```bash
npm ci
npm run dev                      # 开发服务器 http://127.0.0.1:47173/
npm run build                    # 构建游戏，产物在 packages/app/dist/
npm run preview -w @sts2/app      # 预览构建 http://127.0.0.1:47174/
npm test                         # 运行各工作区的测试
```

## 页面参数

| 参数 | 作用 |
|---|---|
| `?seed=<种子>` | 指定本局种子 |
| `?lang=zhs` | 指定语言；不指定时用设置里选过的语言，没选过则跟随设备语言 |
| `?unlock=all` | 全部解锁（等同原版控制台的 unlock all：全部发现、纪元揭示、进阶 10） |
| `?tutorials=off` | 关闭新手提示 |
| `?scene=<场景路径>` | 仅开发服务器：全屏显示单个场景，如 `scenes/rest_site/hive_rest_site.tscn` |

原版的开发者控制台不需要参数：按 `` ` `` 开关，命令见 [dev-console.md](dev-console.md)。

存档保存在浏览器的 IndexedDB（`sts2fs` 库）。IndexedDB 不可用时，存档只保留在当前页面的内存中。

## 工作原理

```
游戏安装包
  ├─ tools/extract.py、audio.py、scenes.py …  ──▶  assets/                  美术、动画、音频、文本、场景
  └─ tools/decompile.sh  ──▶  ref/decompiled
                                 └─ tools/cs2ts（Roslyn） ──▶  packages/core/src/gen   转译出的规则层

packages/core   运行时：C#/.NET 语义（BCL、集合、LINQ、Task、JSON）与 Godot API 的 TypeScript 实现
packages/app    表现层：Preact UI + Pixi 渲染，通过 bridge 接上规则层调用的场景节点
```

| 目录 | 内容 |
|---|---|
| `packages/core` | 转译出的规则层（`src/gen`）和让它跑起来的运行时（`src/rt`），附无头测试 |
| `packages/app` | 浏览器应用：UI、渲染、特效、音频、存档 |
| `tools/cs2ts` | C# → TypeScript 转译器 |
| `tools/*.py` | 资源提取：Godot 资源包、FMOD 音频、Spine 索引、场景与着色器转换 |
| `tools/e2e` | Playwright 脚本：自动游玩、覆盖测试、性能测量、截图 |
| `assets` | 提取并压缩后的游戏资源 |
| `docs` | 文档与截图 |

## 测试

### 最终验收

`npm test` 运行核心测试，覆盖规则启动、战斗、序列化和备份格式。浏览器脚本使用独立的 Playwright 会话，默认连接 `http://127.0.0.1:47173/`，可用 `URL` 指向构建后的预览。

首次运行时用 `npx playwright install chromium-headless-shell` 安装浏览器，再将 `CHROME` 设为可执行文件的实际路径。

```bash
node tools/e2e/continue.mjs /tmp/continue         # 开局、进入首战、保存退出、刷新后继续
node tools/e2e/save-backups.mjs /tmp/backup       # 备份下载、恢复、关页写入日志和多标签页写锁
node tools/e2e/save-reliability.mjs               # 写入失败、重试和恢复事务
```

### 按需检查

| 改动范围 | 脚本 |
|---|---|
| 整局与内容覆盖 | `play.mjs`、`coverage.mjs` |
| 菜单、设置与控制台 | `patchnotes.mjs`、`unlock-all.mjs`、`console.mjs` |
| 局内专项 | `crystal-sphere.mjs`、`event-combat.mjs`、`lords-parasol.mjs` |
| 触屏与渲染 | `touch.mjs`、`aim.mjs`、`webgl-contexts.mjs`、`sculptor-vfx.mjs`、`shaders.mjs` |
| 音频 | `audio.mjs`、`audio-formats.mjs`、`audio-retry.mjs` |
| 截图与性能诊断 | `screens.mjs`、`scene-shots.mjs`、`perf.mjs` |

表中的脚本都在 `tools/e2e/`，各自的输出目录、环境变量和服务器要求见文件头。`screens.mjs` 的截图用于人工查看。

```bash
UNLOCK=0 GOD=1 FULL=1 SEED=E2EFINAL node tools/e2e/play.mjs /tmp/full 12000
node tools/e2e/coverage.mjs /tmp/coverage
CHANNEL=chrome GPU=1 node tools/e2e/perf.mjs /tmp/perf
```

## 从游戏包重新生成

只有在更新游戏版本或修改提取、转译工具时才需要。前提：macOS，已安装 `/Applications/SlayTheSpire2.app`。

```bash
# 1. 工具链
brew install ffmpeg vgmstream uv
curl -sSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 9.0 --install-dir ~/.dotnet
~/.dotnet/dotnet tool install --global ilspycmd
uv venv tools/.venv && uv pip install --python tools/.venv/bin/python pillow fonttools brotli zstandard

# 2. 从游戏包提取资源与参考文件（约 3 分钟）→ assets/、ref/godot、ref/dotnet
tools/.venv/bin/python tools/extract.py
tools/.venv/bin/python tools/audio.py              # FMOD → Opus + 事件数据 assets/audio/events.json（约 5 分钟）
tools/.venv/bin/python tools/audio_index.py
tools/.venv/bin/python tools/audio_mp3.py          # 追加 MP3 兼容资源，供不支持 Ogg/Opus 的浏览器使用

# 3. 反编译 sts2.dll 与 SmartFormat.dll → ref/decompiled、ref/smartformat
tools/decompile.sh

# 4. 生成索引与场景
tools/.venv/bin/python tools/spine_index.py
tools/.venv/bin/python tools/scenes.py

# 5. 转译规则层 → packages/core/src/gen
npm run gen
```
