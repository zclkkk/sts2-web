# Linux 工具依赖与许可

生成工具面向 Linux x86-64。系统提供 Python 3.11+、.NET 9 SDK、Node.js 24、npm、支持 libopus 和 libmp3lame 的 FFmpeg，以及可用 WebGL 的 Chromium。Python 依赖版本固定在 [requirements.txt](requirements.txt)，JavaScript 依赖由仓库根目录的 `npm ci` 安装。Python 虚拟环境与 .NET SDK 通过 `PATH` 选择，Chromium 可通过 `CHROME` 指定可执行文件。

| 随仓工具 | 用途 | 分发来源与许可 |
|---|---|---|
| ilspycmd 9.1.0.7988，原始 NuGet 包 | 反编译游戏与 SmartFormat 程序集 | [上游分发](https://www.nuget.org/packages/ilspycmd/9.1.0.7988) · [许可文本](vendor/ILSpy-LICENSE.txt) |
| vgmstream-cli r2168，Linux x86-64 | 解码游戏音频银行中的采样 | [上游分发](https://github.com/vgmstream/vgmstream/releases/tag/r2168) · [许可文本](vendor/vgmstream-COPYING) |

管线在读取游戏前校验两份分发文件的 SHA-256。[固定指纹](vendor/checksums.json) · [生成与校验命令](../../docs/development.md#从游戏本体生成-web-产物)
