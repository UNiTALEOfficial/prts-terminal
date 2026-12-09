<p align="center">
  <img src="renderer/assets/logo.png" width="104" alt="PRTS">
</p>

<h1 align="center">PRTS Terminal</h1>

<p align="center">
  <b>罗德岛终端服务系统</b><br>
  明日方舟风格的 Claude 桌面客户端，后端是 Anthropic 官方的 Claude Agent SDK
</p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-4.2.11-FFB000?style=flat-square&labelColor=191A1E">
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-FFB000?style=flat-square&labelColor=191A1E">
  <img alt="electron" src="https://img.shields.io/badge/Electron-desktop-FFB000?style=flat-square&labelColor=191A1E">
  <img alt="node" src="https://img.shields.io/badge/Node.js-%E2%89%A518-FFB000?style=flat-square&labelColor=191A1E">
  <img alt="kernel" src="https://img.shields.io/badge/kernel-Claude%20Agent%20SDK-FFB000?style=flat-square&labelColor=191A1E">
</p>

<p align="center">
  <a href="#它是什么">它是什么</a> ·
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-界面">界面</a> ·
  <a href="#-更新与回滚">更新</a> ·
  <a href="#-常见问题">常见问题</a>
</p>

![界面预览](docs/preview.jpg)

---

## 它是什么

PRTS 是一个把 **Claude Code 的 Agent 内核**装进「明日方舟」界面里的 Windows 桌面客户端。后端是 Anthropic 官方发布的 Claude Agent SDK，能力与 Claude 桌面版的 Agent 模式同源：

- 多轮对话、流式输出、思考过程
- 读写文件、执行命令、联网检索与抓取
- 任务规划（TodoWrite）、子代理、计划模式
- 权限审批、向用户提问、上下文压缩
- 长期记忆：每次作战自动读取 `%APPDATA%\PRTS Terminal\memory\` 里的约定

界面完全按《明日方舟》本体的视觉语言重做：石墨黑的作战面板、骨白的正文、琥珀色的信号。不是给终端套一层皮肤，而是把它重新组织成一套**舰桥仪表盘**——左侧作战记录、中间作战终端、右侧干员与遥测。

## ✨ 特性

| | |
|---|---|
| **真正的 Agent 内核** | 背后就是 Claude Code，不是「接了个 API 的聊天框」。工具调用、权限、子代理、计划模式全部可用。 |
| **多 API 与多模型** | 官方或任意中转都能加，自动侦测鉴权方式、拉取模型列表；模型名自动美化成 `Claude Opus 4.1`。 |
| **三栏仪表盘** | 作战记录 / 作战终端 / 干员与遥测。理智、缓存命中率、任务目标、系统日志都在右舷实时更新。 |
| **全息动效层** | 网格、扫描带、巡光、雷达、光标准星，按「满配 / 标准 / 关闭」三档调节，执行中自动加速。 |
| **信任近似原生** | 开机序列、粒子聚合的罗德岛标志、Web Audio 实时合成的开机配乐，全部原生化，不夹带游戏素材。 |
| **一键更新与回滚** | 收到更新包双击 `update.bat`，自动备份、覆盖、装依赖、重启；`rollback.bat` 回到上一版。 |
| **更新即同步** | 每次更新完成后，框架源码自动提交并推送到本仓库，见 [更新与回滚](#-更新与回滚)。 |
| **数据在本地** | API Key 用 Windows `safeStorage` 加密，设置与作战记录都在 `%APPDATA%`，更新与回滚不碰它们。 |

## 🚀 快速开始

### 方式一：安装包（推荐）

到 [Releases](https://github.com/UNiTALEOfficial/prts-terminal/releases/latest) 下载 `PRTS-Terminal-Setup-x.y.z.exe`，双击安装。

- 装到 `%LOCALAPPDATA%\Programs\PRTS Terminal`，**不需要管理员权限**，也不需要先装 Node.js 或 Git
- 会自动创建桌面与开始菜单快捷方式
- 首次启动 Windows 可能提示「已保护你的电脑」（安装包没有代码签名），点「更多信息 → 仍要运行」
- 设置、API Key 和作战记录在 `%APPDATA%\PRTS Terminal`，卸载不会删除

装完直接跳到下面的 [配置 API](#配置-api)。

### 方式二：从源码运行

#### 环境要求

1. Windows 10 / 11
2. **Node.js 18 或更高**：<https://nodejs.org/>
3. **Git for Windows**：Claude Code 在 Windows 上要用 Git Bash 执行命令：<https://git-scm.com/download/win>
4. 你的 API Key（官方或第三方中转）

#### 启动

双击 `启动PRTS.bat`。首次运行会通过国内镜像自动安装依赖，大约需要几分钟。

启动器会拉起 `electron.exe` 后立刻关闭自己的窗口，所以任务栏上不会一直挂着一个黑色的命令行窗口；要看日志的话，按 `Ctrl+Shift+I` 打开开发者工具。

也可以手动启动：

```bat
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm install --registry=https://registry.npmmirror.com
npm start
```

### 配置 API

打开左下角的「终端设置」，在「API 链路」里点「添加 API」：

| 项目 | 说明 |
|---|---|
| 名称 | 随便起，留空就用域名。 |
| Base URL | 中转地址，例如 `https://xxx.com`。**不要**带 `/v1`（带了也会自动去掉）。留空表示 Anthropic 官方。 |
| 鉴权方式 | 多数中转用 `x-api-key`。侦测时如果这种方式被拒，程序会自动试另一种。 |
| API Key | 用 Windows 系统加密（safeStorage）保存在本机。 |

点「保存并侦测」后，PRTS 会识别这是哪家的服务，拉取它的全部模型，过滤掉嵌入、绘图、语音这些不能对话的模型。API 可以加任意多条。所有模型都会出现在「执行」按钮左边的模型选择器里，模型名会自动美化。

模型选择器里标「原生」的是 Claude 系模型，可以直接用。标「需中转转换」的是其他家的模型：PRTS 的内核走 Claude 的 Messages 协议，这些模型要中转支持 Claude 格式转换才能用（New API 等中转一般支持），不支持的话会报错。中转没列出的模型，可以在 API 卡片里手动添加模型 ID。

Windows 上执行命令要用 Git Bash。自动检测失败时，在设置里填 `bash.exe` 的路径，例如 `C:\Program Files\Git\bin\bash.exe`。

## ⌨️ 使用

1. 每个「作战」就是一个会话。第一次发送指令前需要选择「部署区域」（工作目录），PRTS 只在该文件夹内工作。作战开始后部署区域会锁定，因为续接会话依赖原来的目录。
2. 权限模式可以在输入框下方切换：「逐项批准」会在写文件、执行命令前弹出申请；「自动批准文件编辑」只放行编辑类操作；「全部自动执行」不再询问（谨慎使用）；「仅规划，不执行」会先出计划，交给你审批。
3. 读文件、搜索、联网这类只读操作会自动放行；其他操作可以选「本次作战始终批准」。
4. 右侧 HUD 显示：理智（上下文剩余量）、缓存复用（token 累计与缓存命中率）、任务目标（PRTS 的 TodoWrite 清单）和系统日志（内核 stderr，排错时有用）。
5. 可以把文件拖进输入框，或点「附加文件」，文件路径会一并发给 PRTS。
6. 模型选择器顶部可以调推理强度。新版 Claude（4.6 及以后）用自适应思考；其他模型会换算成固定的思考 token 预算，非 Claude 模型是否生效取决于中转。
7. 快捷键：`Enter` 发送，`Shift+Enter` 换行，`Ctrl+M` 切换模型，模型选择器里 `Alt+←→` 调推理强度，`Ctrl+N` 新建作战，`Ctrl+,` 打开设置，`Ctrl+Shift+F` 显示帧率，`F12` 开发者工具，权限弹窗中 `Esc` 驳回。
8. 特效强度可以在设置的「人格与外观」里调：满配、标准、关闭。电脑卡的话调成标准。

想直接预览界面，可以用浏览器打开 `PRTS-界面预览.html`（单文件演示版，模拟了一次完整作战）。

## 🖥️ 界面

整个界面按《明日方舟》的界面语言重做，只用三种颜色：

- **黑**：结构色。窗口标题栏、作战标题栏、小标题色块、发送者名字、干员卡，都是整块黑底白字。
- **白 / 纸色**：底层。浅色主题是近白的作战面板，深色主题是纯黑终端，两者是同一套版式的两种底。
- **橙**：信号色。只出现在当前作战、正在执行、进度条、执行按钮和角标上；是填充，不是发光。

版式是三栏舰桥仪表盘：左舷作战记录、中舱作战终端、右舷干员与遥测。三块面板浮在深空上（深色）或白纸上（浅色），栏间留 9px 缝隙。

- **顶栏与底带**：品牌板、遥测读数片、窗口键；底部一条舰体底带，放条码、SEC / LINK / FREQ 读数和时钟。
- **左舷**：作战记录做成卡片清单，当前作战反白并带琥珀左轨；底部一行系统读数。
- **中舱**：抬头带进度条，四边刻度与 L 角，记录区左侧一条纵向记录轨；底部是指令台，执行中整舱内缩并亮起琥珀警示框。
- **右舷**：干员档案（星级 / 职业 / 精英化 / 信赖）、理智三读数、缓存命中率、舰桥信使预报、任务目标完成度，以及一张作战许可印章——四档权限可以直接点开切换。
- **全息仪表层**：网格、扫描带、巡光、雷达、光标准星、数据雨等装饰，随设置里的「界面动效」三档增减；鼠标停下超过 0.9 秒准星会淡出，不挡阅读；落在输入框里换回 I 型光标。
- **质感**：三档。「流体玻璃」把两栏、标题栏、输入框和弹层做成半透明磨砂，背后两层光雾缓慢漂移；「液态玻璃」在流体背景上再给指令台、弹层与执行按钮套一层 WebGL 折射透镜（边缘高光、轻微色散、指针光照），扭转输入框能看见背后的字被玻璃弯折；「制式」则是实色硬边。

样式按职责分成五份：`styles.css`（基础版式）、`theme.css`（三色与主题）、`fluid.css`（玻璃质感）、`deck.css`（甲板版式）、`vessel.css`（舰体涂装）。换主题不用碰前两份。

## 🧠 长期记忆

PRTS 每次作战都会读取 `%APPDATA%\PRTS Terminal\memory\` 里的记忆文件，按其中的偏好和约定办事（比如用中文回复、各门作业的格式）。对它说「记住……」，它会自己新建或更新记忆文件；设置里的「长期记忆」可以查看全部记忆，或打开文件夹手动编辑。每条记忆是一个 `.md` 文件，`MEMORY.md` 是索引。

## 🎬 开机动画与标志

开机时会先满屏高速写代码（系统重构），然后整个画面破碎成粒子，再聚合成罗德岛标志。点击或按任意键可以跳过，设置里也能关掉。动画带整层三维空间感（透视地面 + 六边形冲击波 + 十六进制字符瀑布 + 全息地球轨道）。粒子聚合的形状取自 `renderer/assets/logo.png`：想换成别的图案，替换这个文件就行。

## 🔤 字体（可选）

界面已经按科技风格排版：英文大写、宽字距，数字用展示字体。什么都不装，也会用 Windows 自带的 Bahnschrift 和微软雅黑。

想更接近游戏，可以把下面这些免费字体安装到系统，或按 `renderer/fonts/放字体到这里.txt` 里的文件名放进该文件夹：Orbitron（英文标题和数字）、Rajdhani（英文标签）、HarmonyOS Sans SC（中文）、JetBrains Mono（代码）。程序会自动优先使用。如果装了游戏原版用的 Novecento Wide，也会被识别。

## 🔄 更新与回滚

- **安装包版**：直接下载新版本的 `PRTS-Terminal-Setup-x.y.z.exe` 再装一遍即可覆盖升级，设置和作战记录都保留。
- **源码版**：把收到的更新包 `prts-update-x.y.z.zip` 放进安装文件夹或「下载」文件夹（也可以直接拖到 `update.bat` 上），然后：

1. 双击 `update.bat`。它会自动关闭 PRTS，备份当前版本，覆盖新文件；依赖有变化时会自动 `npm install`，最后重新打开 PRTS。
2. 更新后出问题，双击 `rollback.bat` 就能回到上一个版本。备份保存在 `backup\` 文件夹里，最多保留 5 份。

你的 API、设置和作战记录都存放在 `%APPDATA%\PRTS Terminal\`，更新和回滚都不会动它们。

### 源码自动同步

框架源码在 <https://github.com/UNiTALEOfficial/prts-terminal>。

双击「更新 PRTS」完成更新后，更新器会把**这次要安装的框架源码**自动提交并推送到上面这个仓库（见 `tools/github-sync.ps1`）。推送走 GitHub REST API，只传内容变化的文件；推送失败不影响更新本身，只会多打一行黄色提示。

仓库只含框架。以下内容不会上传：`node_modules`、`sounds`（游戏原声，有版权）、`backup`、`prts-update-*.zip`、本机的 `.lnk` 快捷方式、`renderer/fonts` 里你自己放的字体。API Key 和作战记录保存在 `%APPDATA%\PRTS Terminal`，本来就不在项目目录里。

第一次使用时，需要给更新器一个 GitHub 令牌（只要一次）：

1. 在 GitHub 打开 **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token**，勾选 `repo`。
2. 在安装目录右键打开 PowerShell，运行：

   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\set-github-token.ps1
   ```

   按提示粘贴令牌（输入不回显），脚本会验证它属于哪个账号、有没有这个仓库的写权限，然后用 Windows DPAPI 加密存到 `%APPDATA%\PRTS Terminal\github-token.dat`。
3. 之后每次更新都会自动使用它。要换令牌或清除，重新运行上面的脚本即可（`-Clear` 只清除）。

令牌只存在本机这个文件里，不写进仓库、不写进设置、不落日志。

## 📦 打包成安装程序（可选）

```bat
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
npm run dist
```

安装包输出在 `dist/` 目录。

## 📁 目录结构

```
src/main.js        Electron 主进程：窗口、IPC
src/agent.js       Agent SDK 封装：流式转发、权限审批、中止
src/store.js       设置（Key 加密）与作战记录存储
src/preload.js     安全桥接（window.prts）
renderer/          PRTS 界面
  index.html       版式骨架
  styles.css       基础版式
  theme.css        配色、PRTS 装饰层
  fluid.css        流体玻璃
  glass.js         液态玻璃适配层（engine.js / snapshot.js 为 MIT 授权的 WebGL 引擎，原样打包）
  deck.css         4.0 甲板版式与仪表件
  vessel.css       舰体涂装
  app.js / hud.js / boot.js / sound.js / markdown.js / models.js / mock.js
  assets/          标志与托盘图
  fonts/           可选字体（占位文件，字体不进仓库）
tools/             update.ps1（更新器）、github-sync.ps1（自动同步）、build-preview.js
```

想改外观：`theme.css` 管配色与装饰，`fluid.css` 管玻璃，`deck.css` 管甲板版式与仪表件，`vessel.css` 管舰体涂装（这四份都是只覆盖、不改前面的）；`styles.css` 只留基础版式。PRTS 的人设提示词可以在设置里改。

## 🎵 开机音效

- 开机配乐全部由 Web Audio 实时合成，与动画逐段同步（静场 → 系统重构 → 冻结碎裂 → 汇聚 → 标志锁定 → 闸门开启）。曲子的走向照《生命流》写：D 小调 → 降 B → F，钢琴由疏到密，弦乐在底下慢慢铺开，标志锁定那一刻落到 F 大调主和弦。**本仓库不附带任何游戏原声。**
- 钢琴是加性合成的：八个分音各自衰减、两条琴弦偏 ±1.6 音分出拍音、起音补一点锤击噪声。弦乐是三层锯齿波 + 慢起音 + 颤音，过一道低通。
- **想直接用《生命流》原曲**：把音频文件放进安装目录的 `sounds` 文件夹，命名成 `boot.mp3`（也支持 .ogg / .m4a / .wav / .flac），或者保持原名——文件名里带「生命流 / life」也会被认出来，文件夹里只有一个音频时也会直接用它。检测到之后合成序曲会整段让开，只留闸门和上线的音效。
- `sounds` 文件夹不在更新范围内，`update.bat` 不会删除或覆盖它；`renderer/fonts` 里你自己放的字体，更新时也会保留。
- 「终端设置 → 人格与外观」里可以开关音效、切换配乐（序曲 / 旧版气声）、调音量、试听。
- 调试：浏览器打开 `renderer/index.html?boott=6000` 可以把开机动画定格在第 6000 毫秒，检查版面。

## ❓ 常见问题

| 现象 | 处理 |
|---|---|
| 内核进程异常退出 | 展开右下角「系统日志」查看原因，常见的是模型名中转不支持，或 Base URL 写错。 |
| 找不到 Git Bash | 安装 Git for Windows，或在设置里填写 bash.exe 路径。 |
| 401 / 403 | Key 错误，或鉴权方式选错，换另一种试试。 |
| 回复没有逐字出现，而是整段出现 | 中转不支持流式传输，功能不受影响。 |
| 从资源管理器拖文件进来没反应 | PRTS 正以管理员身份运行。Windows 不允许把文件从普通权限的资源管理器拖进管理员窗口（拖放是跨进程的 OLE 拖拽，系统在 UIPI 那一层就拦掉了，页面连 `dragenter` 都收不到）。完全退出后重新双击「启动 PRTS」即可；临时的话用「附加文件」按钮或 Ctrl+V 粘贴。 |
| 更新之后拖不进文件了 | 旧更新器在提权状态下直接拉起新 PRTS，管理员权限会一路遗传下来。现在改为交给资源管理器代跑，更新完就是普通权限。彻底退出再启动一次即可。 |
| 单条作战越跑越卡 | 存盘只送变动的尾巴（原来每 8 秒把整份 10–20 MB 作战记录跨进程拷一次，一次 120ms 全卡在界面上），作战结束不整条重画，进行中还会按节点预算收掉最上面的旧记录。 |
| 作战结束后看不到战果 | 每次行动结束都会自动把视角拉到底，战果行和复制按钮补在回复末尾，中途往上翻着看也会跟着落到底部。 |
| 觉得界面太花 / 电脑卡 | 设置 → 人格与外观 → 界面质感切成「制式」，去掉玻璃和背景光雾；再把界面动效调成「标准」或「关闭」。 |
| 更新时提示「没有找到 GitHub 令牌」 | 只影响源码上传，不影响更新。按[源码自动同步](#源码自动同步)跑一次 `tools\set-github-token.ps1`。 |

## 🫧 关于液态玻璃

「液态玻璃」质感的折射 / 色散 / 边缘高光由 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)（MIT License，© 2026 Bilal Abdullah Gürşen）的 WebGL 引擎实现。引擎与 DOM 快照代码以原样打包在 `renderer/engine.js`、`renderer/snapshot.js`，适配层是 `renderer/glass.js`，许可证全文见 `renderer/glass-LICENSE.txt`。

## 🔒 数据存放位置

设置和作战记录保存在 `%APPDATA%\PRTS Terminal\`（`prts-config.json`、`operations\`、`memory\`）。Claude Code 自身的会话转录在 `%USERPROFILE%\.claude\projects\`。GitHub 令牌加密后存在 `%APPDATA%\PRTS Terminal\github-token.dat`。

## ⚖️ 关于 Claude Code

PRTS 本身只是界面与调度层，真正执行任务的是 Anthropic 发布的 **Claude Code**（通过 `@anthropic-ai/claude-agent-sdk` 运行）。

- 安装包里附带的内核 `claude.exe` 与 npm 上发布的版本**逐字节一致**，未做任何修改。
- 使用前需要自己准备 **Anthropic API Key**（或兼容的中转服务）。PRTS 不提供 Claude.ai 账号登录，不代付、不转售、不经手任何 Claude 用量，费用直接记在用户自己的账号上。
- PRTS 是个人项目，**与 Anthropic 无关联，也未获其背书**。文中出现的「Claude」「Claude Code」仅用于说明技术依赖。
- Claude Code 的使用受 Anthropic 的 [Commercial Terms](https://www.anthropic.com/legal/commercial-terms)（Team / Enterprise / API 用户）或 [Consumer Terms](https://www.anthropic.com/legal/consumer-terms)（Free / Pro / Max 用户）约束，详见 [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)。

---

<p align="center">
  <sub>PRTS · Rhodes Island Pharmaceuticals Inc. — 终端服务系统</sub><br>
  <sub>本项目的界面与角色设定为同人作品，与鹰角网络无关；仓库不包含任何游戏素材。</sub>
</p>
