# dsh-plugin-basalt

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com/p/thefirmStone/dsh-plugin-basalt/)

[English](README.md) · 简体中文

一个 [DeepSeek Harness](https://github.com/deepseek-ai) 插件包，把**本机
[Basalt](https://basalt.jgulfo.com/) 推理服务**接入 DSH：将服务注册为模型 provider，
提供检查与控制服务的工具，识别本机 NVIDIA 显卡，并规划哪些 Basalt 模型包能在
指定上下文下运行。

一切都在本机完成，没有任何请求离开这台机器。

## 功能

- **将 `basalt` 注册为模型 provider。** 路由会像其他 provider 一样出现在模型选择器
  和 Models 设置页中，模型名称与上下文窗口取自服务器实际上报的值。运行时需要的
  两处注册都已完成：适配器（`registerAdapter`）与 provider 目录项
  （`registerConfigurableProviders`）——只注册前者时适配器存在但无人列出。
- **六个 Agent 工具。** `basalt_status`、`basalt_chat`、`basalt_config`、
  `basalt_control`、`basalt_hardware`、`basalt_models`。
- **独立的设置页面**（设置 → Basalt）：服务状态与显存/内存专家分布、本机显卡与
  显存、以及可运行模型包的表格（含推荐设置、下载命令、公开评分与包质量）。监听
  端口与绑定地址也可在页面上修改（默认端口 8080）；保存后会重启服务。新增「实时状态」
  区块通过 Host 代理 Basalt 自身的 `api/state/stream`，模型加载时会显示引擎上报的真实
     百分比和已载入 GiB；另有按钮打开 Basalt 的完整监控页，还有一个**中文监控页**，
   挂载在 Basalt 自己的端口下：`http://127.0.0.1:8080/zh/`，就在原始监控页旁边。
   它直接读取 Basalt 原生的状态流与日志流（复用会话里的 API key），不依赖 DSH 端口。
   实时区还会列出占用的槽位
  （状态、tok/s、已生成、上下文）、排队请求和最近完成的请求；Basalt 的日志流也经 Host
  代理成一个可折叠的日志尾部面板。模型设置先显示常用字段，其余调参项收在「显示高级
  设置」后（会记住展开状态）；内置术语表解释 KV 缓存、专家放置、草稿器、草稿窗口、
  n-gram 表、图片输入等。破坏性操作使用页内确认，未保存的草稿有计数提示并在离开页面前
  提醒。
- **进程控制。** 通过配置的启动脚本启动、停止、重启服务，并等待 `/health` 应答。
- **压缩安全。** 路由报告每个别名的上下文窗口——优先读实时服务器，其次读配置文件
  ——这样压缩后端在服务停机时也能给请求定价。

## 环境要求

| | |
|---|---|
| DSH | `>=0.4.0-rc.1 <0.5.0-0` |
| 操作系统 | Windows。进程控制会调用 `cmd.exe` 与 `powershell.exe`；路径与启动脚本均为 Windows 形态。 |
| 显卡 | 一块 NVIDIA Blackwell 显卡（sm_120），显存足够容纳所选模型包。`basalt_hardware` 会报告本机是否满足。 |
| 服务端 | 一个你自己安装的 Basalt 服务。本插件包只是客户端与控制器——不附带引擎，也不附带任何模型权重。 |

## 安装

```sh
dsh plugin add github:OWNER/dsh-plugin-basalt
```

然后为它添加一行配置。**两个路径都是可选的**：什么都不填时，插件会自动寻找安装
位置——正在运行的 `basalt.exe`、`PATH` 上的、`BASALT_HOME`、或常规安装目录——
并自动填入。

```yaml
- id: basalt
  name: dsh-plugin-basalt
  config:
    endpoint: http://127.0.0.1:8080
    # configPath / startScript：自动探测；显式填写可固定到特定安装
    autoStart: false
```

重启 DSH，打开 设置 → Basalt，点击**刷新**。服务已在运行时页面会自动填充；未运行时
点击**启动服务**，插件会通过探测到的启动脚本拉起它。`basalt_status` 会报告路径
来自哪里（`install ... (auto-detected)`）。

## 配置

所有键都是可选的。两个路径未填时自动探测，显式值永远优先于探测结果。

| 键 | 默认值 | 含义 |
|---|---|---|
| `endpoint` | `http://127.0.0.1:8080` | Basalt 服务的基础 URL。若在设置页改了服务监听端口，这里也要同步更新（它在 DSH 启动时读取）。 |
| `apiKey` | *（空）* | 以 `--api-key` 启动的 Basalt 服务所需的 Bearer 令牌；无密钥的服务留空即可。插件发出的每个请求（状态、日志、模型列表、对话）只在配置了密钥时才带上它；密钥保存在你的 DSH profile 里，不写入插件。 |
| `configPath` | *（自动探测）* | 本插件读写的 `basalt_config.json`。`basalt_config` 工具与服务停机时播报别名都需要它。 |
| `startScript` | *（自动探测）* | 启动服务的 `.cmd` 脚本。`basalt_control start` 与 `autoStart` 需要它。 |
| `requestTimeoutMs` | `600000` | 单请求超时。 |
| `contextWindow` | `0` | 服务器与配置文件都读不到时对外播报的容量。 |
| `attachmentsDir` | `$DSH_HOME/attachments/v1` | provider 路由读取图片字节的位置。 |
| `autoStart` | `false` | 挂载时若服务未应答则自动拉起。 |
| `startMode` | `window` | 服务的启动方式。`window` 保留服务自己的最小化控制台窗口（日志可见、可关闭窗口停止）；`silent` 不打开任何窗口，并把脚本输出追加到启动脚本旁的 `<startScript>.log`。静默模式通过生成的 `<startScript>.silent.vbs` 启动器，在隐藏控制台的 PowerShell 下运行脚本——否则脚本里的控制台程序会自己新建一个可见控制台窗口。在 bundle patch 中设置，或在设置页（设置 → Basalt → 服务启动方式）中选择：Host 会通过 configEditor 写回这一行的配置并热重载插件，改动在下次启动服务时生效。 |

### 探测如何工作

引擎位于 `<root>/app/bin/basalt.exe`，配置在其旁的 `<root>/app/basalt_config.json`，
启动脚本与之同目录，模型包在 `<root>/models`。探测源按以下顺序尝试：

1. 配置行里的 `configPath` / `startScript` —— 有一个就够，因为另一个通常在旁边
2. `BASALT_HOME` —— 指向某个安装的显式指针
3. 正在运行的 `basalt.exe` —— 它自己的路径是最强的证据
4. `PATH` 上的 `basalt.exe`
5. 常规目录：`%LOCALAPPDATA%\Basalt`、`~\Basalt`、`%ProgramFiles%\Basalt`、
   `C:\Basalt`、`D:\Basalt`

仍无法解析的行也会加载，但会给出警告：工具可用，`basalt_config` 与
`basalt_control start` 会报告缺哪个键，设置页会如实说明，而不是对一个它不认识的
目录提供下载。

## 工具

| 工具 | 返回内容 |
|---|---|
| `basalt_status` | 可达性、已加载模型、上下文、显存/内存分布、专家放置、最近一次请求的吞吐量，以及本插件成功注册了什么。只读。 |
| `basalt_chat` | 对本地模型的一轮对话，附带解码/预填充计时。 |
| `basalt_config` | 读配置文件，或写模型/服务键并重启。 |
| `basalt_control` | `start` / `stop` / `restart` / `status`。 |
| `basalt_hardware` | 显卡名、显存、计算能力、Blackwell 检查、驱动、内存。只读。 |
| `basalt_models` | 指定上下文下哪些模型包适合本机显卡、哪些已下载、其余的下载命令。只读。 |

## 说明

- **一次只加载一个模型包。** 切换会卸载当前包再加载下一个，约一分钟。路由 id
  跟随别名，因此 profile 里指名旧别名的设置也要跟着改。
- **什么都不猜。** 模型名称与每个上下文窗口都来自实时服务器或配置文件。写死的
  常量会悄悄把对话压到模型实际容量之下，或者承诺它没有的东西。
- **KV 开销是测出来的，不是假定的。** KV 池随对话增长，其每 token 字节数是已加载
  模型包的事实。服务在应答时，规划用 `vram_parts.kv` 除以 `ctx_used` 给它定价；
  文档中的每单元格表只是兜底，在编写此插件的机器上它把真实数值低估了约 15%。
  `basalt_models` 与设置页都会说明用的是哪一个。
- **桌面的占用是一次采样内的一次减法。** `nvidia-smi` 的 `memory.used` 在服务器
  自身数值的两侧各读一次，因此 `desktopGiB` 不是两个相隔数秒的数之差。结果会记录
  下限是否生效，所以一个可疑的整数 0.5 GiB 可以被追溯，而不是靠猜。
- **`max-running` 跟随显卡。** 每个并发槽位多付一份对话的 KV。总是提供一个槽位；
  16 GB 卡保持一个，32 GB 卡最多提供四个，更大的 `max-context` 会消耗槽位。
- **非 Blackwell 显卡最先被点名。** 适配数值仍然描述内存，所以 `basalt_models`
  与设置页会先说明引擎在那里拒绝启动这一事实，而不是留到启动时才发现。
- **社区测速实时拉取，带显卡/量化过滤。** 规划读取
  `basalt.jgulfo.com/api/runs`，并提供上下文、**显卡**、**量化**与 KV 的下拉框。
  每项默认取探测到的配置（运行中服务器的上下文、本机显卡），什么都没探测到时取
  *全部*；用户的选择优先于默认值。均值、范围、样本数与日期跨度按当前过滤重算。
  双卡运行是另一台机器，会从单卡数值中排除。网站不可达时该行显示无速度而不是
  过期数值，拉取失败会如实报告。
- **被拒绝的请求按拒绝报告。** Basalt 的内存守卫会在流中回一个
  `{"error": ...}` 帧；适配器把它转成携带服务器消息的 `error` 结束，而不是一个
  空的助手轮次。

## 开发

浏览器页面 `client.js` 是**生成**的：源码在 `ui/`（`helpers.js`、`styles.js`、`net.js`、
`page.js`、`apply.js`），两份字典由 `locale/*.json` 生成。改动其中任意一处后：

```sh
npm install        # 仅渲染冒烟测试需要的开发依赖
npm run build      # 由 ui/ + locale/*.json 重建 client.js
```

若提交的 `client.js` 与重新构建的结果不一致，`check-client-build.mjs` 会失败。

```sh
node tests/check-banner.mjs     # 启动脚本横幅跟随配置
node tests/check-models.mjs     # 注册表校验的适配器元数据
node tests/check-patch.mjs      # cordis.patch.yml 可解析；压缩配置加载安全
node tests/check-rank.mjs       # 模型排序：已安装优先，不可运行垫底
node tests/check-scores.mjs     # 跑分/量化表：键合法、不可变
node tests/check-community.mjs  # 运行匹配与聚合（离线样例）
node tests/check-community-live.mjs  # 实时 API 的形状（离线时跳过）
node tests/check-kv.mjs         # KV 开销：实测斜率胜过查表
node tests/check-slots.mjs      # max-running 跟随显存、上下文与模型大小
node tests/check-discovery.mjs  # 未配置的行找到自己的安装
node tests/check-stream.mjs     # SSE → Harness StreamChunk 契约（需要运行中的服务）
node tests/check-switch.mjs     # 下载与切换路径
node tests/check-port.mjs       # 端口修改校验与 endpoint 重建
node tests/check-startmode.mjs  # 静默/显式启动接线
node tests/check-silent-launch.mjs  # 隐藏的 wscript 启动器与 Unicode 路径
node tests/check-locale-parity.mjs  # 客户端字典 == locale/*.json
node tests/check-live-stream.mjs    # 状态流 + 日志流的 Host SSE 代理接线
node tests/check-ui-a11y.mjs        # 无障碍、确认条、术语表
node tests/check-client-build.mjs   # client.js == ui/ + locale/ 的重新构建
node tests/check-ui-render.mjs      # client.js 在 en + zh 下能渲染（SSR）
node tests/check-stream-abort.mjs   # 被中止的流以 finish chunk 收尾，绝不抛出
node tests/check-route-hardening.mjs # 写路由：键白名单与批处理元字符安全
node tests/check-monitor.mjs        # DSH 端口中文监控页的路由与入口
node tests/check-monitor-zh.mjs     # /zh/ 与原始页同构并翻译其文案
node tests/check-mount-zh.mjs       # /zh/ 挂载幂等且可回退
```

挂载中文监控页到 Basalt 端口：

```sh
node scripts/mount-zh.mjs --app-dir E:/AISpace/basalt/app
# 之后重启 Basalt —— handler 在启动时加载
node scripts/mount-zh.mjs --app-dir E:/AISpace/basalt/app --unmount
```

挂载与卸载都是幂等的，会备份原始 `handler.py`，卸载时逐字节还原。测试在临时目录里
验证，从不触碰真实安装。

需要运行中服务的检查需要先有服务器；其余离线可跑。每个脚本打印自己的
`PASS`/`FAIL` 小结，失败时以非零码退出。

## 许可

MIT