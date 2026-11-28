<div align="center">

# sts2-web

**在浏览器里运行的《Slay the Spire 2》**

基于原作 v0.114.0 的纯静态单人网页版。游戏规则由 C# 转译为 TypeScript，界面与战场使用 Preact 和 PixiJS。

[在线游玩 · GitHub Pages](https://zclkkk.github.io/sts2-web/) · [在线游玩 · Cloudflare Workers](https://sts2-web.zclkkk.workers.dev/)

[特性](#特性) · [截图](#截图) · [本地运行](#本地运行) · [引擎架构](docs/architecture.md) · [开发与发布](docs/development.md) · [控制台](docs/dev-console.md)

<img src="docs/screenshots/menu.jpg" alt="主菜单" width="860">

</div>

> [!IMPORTANT]
> 这是一个非官方的学习项目，仅供学习使用，与 Mega Crit 无关。
> 《Slay the Spire 2》及其美术、音频、文本的版权归 Mega Crit 所有。支持原作请[购买正版](https://store.steampowered.com/app/2868840/Slay_the_Spire_2/)。

## 截图

| | |
|:---:|:---:|
| <img src="docs/screenshots/character-select.jpg" alt="角色选择"><br>角色选择 | <img src="docs/screenshots/map.jpg" alt="地图"><br>地图 |
| <img src="docs/screenshots/combat.jpg" alt="战斗"><br>战斗 | <img src="docs/screenshots/boss.jpg" alt="Boss 战"><br>Boss 战 |
| <img src="docs/screenshots/event.jpg" alt="事件"><br>事件 | <img src="docs/screenshots/shop.jpg" alt="商店"><br>商店 |
| <img src="docs/screenshots/upgrade.jpg" alt="升级卡牌"><br>休息处升级卡牌 | <img src="docs/screenshots/treasure.jpg" alt="宝箱"><br>宝箱 |

## 特性

- **三种单人模式**。默认全解锁。Standard 可选择六个角色和 0–10 进阶。Blitz 有 0–5 进阶、线性路线和专属商店。Dread 固定进阶 10，支持轮换角色和连胜记录。
- **六个角色**。铁甲战士、静默猎手、故障机器人、储君、亡灵契约师和愚者（The Fool）均可游玩。愚者的战斗界面显示箭矢数量和本回合打出的旋律。
- **图鉴和对局记录**。卡牌、遗物和药水可以直接浏览，统计和历史按实际对局记录。
- **资源和语言**。构建包含场景、Spine 动画、音频和 17 种语言的本地化资源。
- **本地存档**。对局保存在浏览器的 IndexedDB 中，支持保存退出与继续。两个在线入口各自保存进度，可在设置中导出备份并在另一站恢复。

每日挑战与自定义模式不开放。

## 本地运行

推荐使用 Node.js 24 和自带的 npm。在仓库根目录运行以下命令。

```bash
npm ci
npm run dev     # http://127.0.0.1:47173/
```

用 `npm run build` 生成 `packages/app/dist/`，再用 `npm run preview -w @sts2/app` 在本机预览静态产物。

构建、测试、页面参数、工作原理以及如何从游戏包重新生成资源，见[开发文档](docs/development.md)。

## 声明

本仓库基于 [moonrailgun/sts2-web](https://github.com/moonrailgun/sts2-web)。

本项目仅供学习使用，不得用于商业用途。仓库中的游戏资源（`assets/`）和转译生成的规则层（`packages/core/src/gen/`）来自《Slay the Spire 2》，版权归 Mega Crit 所有。权利人可通过仓库 Issue 联系维护者。
