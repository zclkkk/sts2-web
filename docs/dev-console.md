# 开发者控制台

原作的 `DevConsole` 和各命令处理器随规则层转译，Web 实现对应 `NDevConsole` 的输入、补全和输出界面。控制台可跳转到指定房间或战斗，并查询或修改当前局的玩家状态。

## 启用与开关

开发服务器、构建产物和线上均默认启用。

按 `` ` ``、`'`、`^`、`*`（或 Shift+8）任意一个打开，再按一次关闭。焦点在别的输入框里时不会打开。主菜单和局内均可打开，大部分命令需要进行中的对局。

控制台打开时键盘归它所有，游戏里的快捷键不会响应。

## 按键

| 按键 | 作用 |
|---|---|
| Enter | 执行命令，候选菜单打开时确认选中项 |
| Tab | 补全。只有一个候选时直接填入，多个候选时打开菜单，再按是下一项 |
| ↑ / ↓ | 翻历史命令（最多 40 条），候选菜单打开时上下移动 |
| Esc | 先退出候选菜单，再按关闭控制台 |
| F11 | 半屏 / 全屏切换 |
| Ctrl+L | 清空输出 |
| Ctrl+U | 清空当前输入（内容进入粘回缓冲） |
| Ctrl+C | 清空当前输入 |
| Ctrl+A / Ctrl+E | 光标到行首 / 行尾 |
| Ctrl+K | 删到行尾 |
| Ctrl+W | 删前一个词（浏览器保留了这个组合键的平台上无效） |
| Ctrl+Y | 粘回 Ctrl+U / K / W 删掉的内容 |
| Ctrl+D | 关闭控制台 |

候选菜单打开时继续打字可以筛选。只剩一个候选时，输入框里会用灰字提示补全结果。

控制台按原作处理字符输入与关闭时的状态。

- 在控制台里按 `'` 或 `*` 会直接关掉它，所以这两个字符打不进去。
- 关闭后输入框里的文字会保留，下次打开还在。

## 约定

- 卡牌、遗物、药水、遭遇战和事件使用**原作 Id**，如 `BODY_SLAM`、`FIRE_POTION`。输入时忽略大小写，命令后加空格并按 Tab 可查看候选。
- **目标下标（target-index）** 按战斗中的生物排列，`0` 是玩家，敌人从 `1` 开始。`kill` 是例外，它的下标只数敌人，`0` 是第一个敌人。
- **手牌下标（hand-index）** 从左数，`0` 是最左边那张。
- 命令格式用 `< >` 标记必填参数，用 `[ ]` 标记可选参数。

## 内置命令

| 命令 | 作用 |
|---|---|
| `help` | 列出所有命令 |
| `help <命令>` | 显示某个命令的参数和说明 |
| `clear` | 清空输出 |
| `exit` | 关闭控制台 |

## 跳转

都需要在一局游戏中。跳转会计入楼层数，和正常走进房间一样。

| 命令 | 作用 | 例子 |
|---|---|---|
| `fight <遭遇战>` | 进入指定遭遇战。Id 以 `_WEAK`、`_NORMAL`、`_ELITE`、`_BOSS` 结尾 | `fight BYRDONIS_ELITE` |
| `event <事件>` | 进入指定事件 | `event AROMA_OF_CHAOS` |
| `ancient <先古之民> [选项]` | 进入先古之民的事件。指定选项时，强制出现文本键包含该值的选项。可选 `NEOW`、`OROBAS`、`PAEL`、`TEZCATARA`、`NONUPEIPE`、`TANX`、`VAKUU`、`DARV` | `ancient NEOW` |
| `room <类型>` | 进入指定房间，类型可选 `Monster`、`Elite`、`Boss`、`Treasure`、`Shop`、`Event`、`RestSite`、`Map` | `room Shop` |
| `act <序号\|Id>` | 输入数字跳到本局对应幕（从 1 起）。输入 Id 则替换当前幕并重新进入，可选 `OVERGROWTH`、`HIVE`、`GLORY`、`UNDERDOCKS` | `act 2`、`act GLORY` |
| `travel` | 切换“任意移动”。开启后可点击地图上所有节点 | `travel` |

## 玩家状态

需要在一局游戏中，战斗内外都能用。

| 命令 | 作用 | 例子 |
|---|---|---|
| `gold <数量>` | 增加金币，负数是扣除 | `gold 999`、`gold -30` |
| `heal <数量> [友方下标]` | 回复生命，默认回复玩家，数量不能为负 | `heal 20` |
| `relic [add\|remove] <遗物>` | 获得或移除遗物，不写动作就是获得。Id 可部分匹配，按完全相同、前缀相同、包含输入文本的顺序查找 | `relic add ANCHOR`、`relic remove ANCHOR` |
| `potion <药水>` | 获得药水。药水栏满了也会回显成功，但拿不到 | `potion FIRE_POTION` |
| `card <卡牌> [牌堆]` | 生成一张牌放进指定牌堆，默认 `Hand`。牌堆有 `Hand`、`Draw`、`Discard`、`Exhaust`、`Deck`。战斗外只能用 `Deck`（加进牌组）。手牌上限为 10 张 | `card BASH`、`card BASH Deck` |
| `remove_card <卡牌> [牌堆]` | 移除第一张同 Id 的牌，牌堆只能是 `Hand`（默认，仅战斗中）或 `Deck` | `remove_card STRIKE_IRONCLAD Deck` |
| `godmode` | 切换无敌。开启时及之后每场战斗开始时，玩家获得 9999 层力量、缓冲和再生 | `godmode` |
| `die` | 杀死玩家，本局结束 | `die` |

## 战斗

只在战斗中有效。

| 命令 | 作用 | 例子 |
|---|---|---|
| `kill [敌人下标\|all]` | 杀死一个敌人，默认第一个。`all` 选中全部敌人 | `kill all` |
| `win` | 清掉所有敌人的能力后全部杀死，赢下这场战斗 | `win` |
| `damage <数量> [目标下标]` | 造成不受加成影响的伤害，默认打所有敌人 | `damage 10`、`damage 5 0` |
| `block <数量> [目标下标]` | 给予格挡，默认给玩家 | `block 20` |
| `power <能力> <层数> <目标下标>` | 给目标加能力，三个参数都必填。Id 以 `_POWER` 结尾。已有能力按原层数增减 | `power VULNERABLE_POWER 2 1` |
| `energy <数量>` | 增加能量 | `energy 5` |
| `stars <数量>` | 增加辉星 | `stars 3` |
| `draw [张数]` | 抽牌，默认 1 张 | `draw 2` |
| `upgrade [手牌下标]` | 升级一张手牌，默认最左边那张 | `upgrade 2` |
| `enchant <附魔> [数量] [手牌下标]` | 给一张手牌加附魔，数量默认 1，默认最左边那张 | `enchant ADROIT 1 0` |
| `afflict <侵蚀> [数量] [手牌下标]` | 给一张手牌加侵蚀，数量默认 0，默认最左边那张 | `afflict BOUND 1 0` |

## 进度与其他

不需要在一局游戏中。

| 命令 | 作用 | 例子 |
|---|---|---|
| `unlock <类型> [Id…]` | 把内容标记为已发现并写入进度档。类型有 `cards`、`potions`、`relics`、`monsters`、`events`、`epochs`、`ascensions`、`all`。省略 Id 时选择该类型的全部内容。普通新局默认使用全解锁内容池，命令写入当前档案的发现与进度记录 | `unlock all`、`unlock cards BASH` |
| `achievement <unlock\|revoke\|check> [成就]` | 解锁、撤销或查询成就。成就 Id 使用小写蛇形。`unlock` 和 `revoke` 不写 Id 就是全部 | `achievement check all_cards_upgraded` |
| `instant` | 开关 Instant 快速模式（没有动画和等待）。有些事件的动画循环在这个模式下会空转。下次启动会恢复成 Fast | `instant` |

## 命令示例

```text
# 指定遭遇并开启无敌
fight BYRDONIS_ELITE
godmode

# 携带遗物进入 Boss 房间
relic add ANCHOR
room Boss

# 在战斗中获得手牌与能量
card BODY_SLAM
energy 5

# 查看第三幕地图并允许自由移动
act 3
travel
```

## 对存档的影响

- 命令修改运行中的状态。继续游戏时读取最近一次保存的房间入口。
- `unlock` 和 `achievement` 写的是进度档，一局结束后也不会消失。
- 命令历史使用当前账户在 `user://` 下的 `console_history.log`，控制台在首次打开时初始化。
- 不想动常用存档时，用无痕窗口或另一个浏览器配置来调试。

## 网页版的差异和已知问题

以下命令依赖 Steam、Sentry、系统文件管理器或产品范围外的场景，Web 控制台省略其注册。

`art`、`cloud`、`getlogs`、`leaderboard`、`log-history`、`multiplayer`、`open`、`sentry`、`trailer`。

部分命令受运行环境限制。

- `log [类型] <级别>` 的枚举名称解析受限。例如，输入 `log Info` 会返回参数解析错误。
- `dump` 回显成功，数据写入 Info 级日志，浏览器控制台不显示这份输出。
- `power` 正常施加能力，回显目标使用字符编码数组。例如玩家显示为 `[80,76,65,89,69,82]`。
- 依赖手牌的命令（`card` 默认牌堆、`remove_card` 默认牌堆、`upgrade`）在战斗外会报 `Tried to get Hand pile while out of combat`。`remove_card` 在战斗外也没有补全候选。

## 实现与源码对照

| 入口 | 内容 |
|---|---|
| [控制台界面](../packages/app/src/ui/devconsole.tsx) | 按键、补全、命令历史和 Web 命令过滤 |
| [生成的规则层](../packages/core/src/gen/sts2.ts) | `DevConsole`、各命令处理器和参数解析 |
| [控制台浏览器测试](../tools/e2e/console.mjs) | 菜单与局内的开关、补全、执行和历史记录 |

查看原作的命令分派与实现，可在仓库根目录运行下列命令。其输入路径相对于 管线生成的原作参考目录。[生成管线](development.md#从游戏本体生成-web-产物)

```bash
./tools/port inspect csharp/sts2/MegaCrit/Sts2/Core/DevConsole/DevConsole.cs
```
