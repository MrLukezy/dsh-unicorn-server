# dsh-unicorn-server

独角兽（unicorn）本地游戏服的 DSH 插件：右侧面板 + 对话内工具，管编译、重启、日志和配置。

- 面板：左侧栏 🦄「独角兽本地服」→ 打开右侧 Sidebar 的「独角兽本地服」tab（右侧不可用时退回到主区域显示）
- 工具：`unicorn_server`（`status` / `logs` / `search` / `start` / `stop` / `restart` / `build` / `build_restart` / `file_get` / `file_save`）
- `@`：输入框敲 `@` 选「独角兽本地服」，序列化成 `<unicorn-server id="unicorn-local" name="独角兽本地服"/>`

用法、配置项和边界见 [docs/DETAIL.md](docs/DETAIL.md)。

```bash
# 安装（DSH Desktop → 插件 → 添加本地目录，指向本目录）
# 或：插件管理里 install_bundle 指向这个绝对路径
```

配置全部在 `cordis.patch.yml` 的 `config` 里；换机器时改 `projectRoot`、`deployDir`、`javaExe`、`javaHome`、`mvnCmd`。