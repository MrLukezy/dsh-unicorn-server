# 独角兽本地服 · 使用说明

在本机管理独角兽（unicorn）游戏服：一个右侧面板 + 一个对话内工具，不用再来回切终端。

## 入口

| 位置 | 怎么用 |
|---|---|
| 左侧栏 🦄「独角兽本地服」 | 点一下，右侧 Sidebar 开出「独角兽本地服」tab；右侧开不出来时面板直接铺在主区域 |
| 右侧 Sidebar | 面板本体：状态、四个控制按钮、日志、配置 |
| 输入框敲 `@` | 选「独角兽本地服」，草稿里是一个 chip，模型据此知道你说的是这台 |
| 对话 | 直接说「看下本地服的报错」「重启本地服」，模型调 `unicorn_server` |

## 面板

### 状态卡片

- 顶部：图标、名称、`PID` 与 jar 时间（一行读完）
- 状态：运行中 / 已停止 + 已运行时长；三个端口做成圆点徽章，绿点表示已监听
- 提示：源码比 jar 新时提示「建议先编译」；`deploy/lib` 与 `target` 的 jar 不一致时警告，并在提示行右侧出现「同步 jar」
- 「详情」展开显示 jar 修改时间、体积、部署同步状态、日志体积、最新源码文件名

### 四个按钮

| 按钮 | 做什么 | 耗时 |
|---|---|---|
| 编译 | `mvn install -DskipTests`，成功后按 sha256 校验并同步 jar 到 `deploy/game/lib` | 约 2 分钟 |
| 重启 | 杀掉整棵进程树，等端口释放，再启动并等三个端口就绪 | 约 4 分钟 |
| 编译并重启 | 上面两步连着做 | 约 6 分钟 |
| 停止 | 杀进程树并等端口释放 | 十几秒 |

编译和重启都是后台任务，按钮点完立刻返回，进度在状态卡片下方的任务卡里滚动；任务跑着的时候按钮会禁用，避免重复点。

> 为什么编译后要同步 jar：`maven-antrun-plugin` 的 `copy` 默认 `overwrite=false`，只在「源比目标新」时才拷。本机时钟回退过，jar 的时间戳会跑到源码前面，于是编译成功但部署目录里的 jar 没换——这条校验就是为这个坑准备的。

### 日志

- 文件下拉：`log/` 下所有 `.log`
- 级别：全部 / 错误 / 警告（按日志行的 `|级别|` 段匹配）
- 关键字：回车即时搜索，服务端过滤
- 行数：底部左下角的 `300 行 ▾`，可选 300 / 1000 / 3000
- 自动：每 2.5 秒拉一次，滚动条停在底部时自动跟随；右侧圆形按钮手动刷新
- 点行选中，底部「复制」复制选中行；行号按整文件计算，可以和编辑器对上

**贴进对话**：优先级是「选中的行」→「最近的 ERROR 行」，复制时自动加上一行来源说明，然后提示去输入框 `Ctrl+V`。插件不会替你改输入框里的草稿，粘贴这一步由你做主。

### 配置

白名单只有这些文件（可在 `cordis.patch.yml` 的 `editableFiles` 里改）：

- `trunk/deploy/game/conf/game.properties`
- `trunk/deploy/game/serverInfo.txt`、`trunk/deploy/game/conf/serverInfo.txt`
- `build.bat` / `run.bat` / `build_and_run.bat`

保存前会把旧文件复制成 `<文件名>.bak-<时间戳>`，同一文件最多留 10 份。`deploy/game/conf/config_data` 是过期副本，不在白名单里，也不会被读。

## 对话内工具

`unicorn_server`，动作：

| action | 说明 |
|---|---|
| `status` | 进程、端口、jar 新鲜度、当前任务 |
| `logs` | 取尾部日志，可带 `level` / `keyword` / `lines` |
| `search` | 在整个保留日志里按关键字搜（最多 3000 行结果） |
| `start` / `stop` / `restart` | 进程控制；`restart` 会等端口就绪才返回 |
| `build` / `build_restart` | 编译（含 jar 同步）/ 编译后重启，返回 job id |
| `file_get` / `file_save` | 读写白名单里的配置文件，保存同样留备份 |

`@` 选中的 token 长这样，模型会直接拿它当目标，不再反问是哪台：

```xml
<unicorn-server id="unicorn-local" name="独角兽本地服"/>
```

## 配置

全部在 `cordis.patch.yml` 的 `config` 里。改机器时重点看这几项：

- `projectRoot` / `deployDir` / `pomPath`：仓库与部署目录
- `javaExe` / `javaHome` / `mvnCmd`：JDK 与 Maven 的绝对路径（本机的 `JAVA_HOME` 指向一个已删除的目录，所以这里写死）
- `ports`：三个端口都监听才算启动完成
- `allowControl: false`：只保留查看能力，编译/重启/停止/写文件全部拒绝

## 图标

`icon.png`（256×256，透明圆角）由 HFSY 生图产出，插件列表与详情页读它；界面里的左侧栏图标用的是同一张图缩到 64px 后内联进 `client.js` 的 data URI，不依赖额外的资源路由。各尺寸效果见 `docs/img/icon-sizes.png`。

## 外观

走 macOS 那一路：留白优先、发丝级边框、单一强调色（`#0a84ff`），标题与数值用等宽数字，日志用等宽字体但放大行距。

![面板外观](img/panel-design.png)

- 颜色全部取自宿主的 `--dsw-alias-*` 变量，深浅色主题都跟随
- 按钮三档：主操作（蓝色填充 + 顶部高光）、次级（半透明填充）、危险（红字无底）
- 动效克制，且尊重系统的「减少动态效果」：面板淡入上移 5px、页签切换重新淡入、任务条脉冲点、开关滑块、详情展开用 `grid-template-rows` 平滑撑开、按钮按下缩放 0.97、提示 Toast 上浮

## 边界

- 只做「编译 / 重启 / 看日志 / 改白名单文件」，不提供交互式 shell
- 启动输出单独写到 `log/daemon.out.log`，游戏日志还是 `log/gameserver.log`
- 重启用的是 `taskkill /T /F`（整棵进程树），不会走优雅停机
- 面板「贴进对话」是复制到剪贴板，不自动写草稿；这是刻意的，避免覆盖你正在输入的内容
- 进程识别按「命令行里包含 `com.elex.billion.icefire.game.GameMain`」判定，本机同时跑多个服时需要改 `mainClass` 区分