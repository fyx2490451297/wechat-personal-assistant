# WeChat Personal Assistant

面向 Raspberry Pi 5 的家庭微信助手。v0.1.0 接入腾讯微信插件及 ChatGPT，v0.2.0 支持 [Notion 菜单查询](menu/README.md)，v0.3.0 增加 [家庭成员绑定、私聊隔离和验收](docs/family.md)。v0.4.0 支持[个人记餐和营养小计](docs/meals.md)。v0.5.0 支持[共享库存和补货](docs/inventory.md)。收支写入尚未开放。 v0.5.1 已提供[数据库部署与恢复](docs/database.md)，v0.5.2 已提供[Notion 单向镜像](docs/notion-import.md)，业务读写仍在原路径。 v0.5.3 增加[标准食材与营养参考库](docs/catalog.md)。 v0.5.3.1 扩充中文食材和中国食物成分表对照。

v0.5.4 支持[微信家庭菜谱与营养换算](docs/recipes.md)。 v0.5.5 支持按人数预览食材用量、修正实耗并确认扣库存。

## 快速开始

在 64 位 Raspberry Pi OS 的独立普通用户下运行。请先安装 ARM64 Node.js 24 LTS（至少 24.16.0）、npm、Git 和 util-linux，确保用户级 systemd 正常。不要使用 Jenkins 服务账号。请在包含本版本的项目根目录运行以下命令。

```bash
export PATH="$HOME/.local/bin:$PATH"
bash scripts/setup.sh --dry-run
```

PR 合并后克隆默认分支即可。预检通过后按[部署与验收](docs/bringup.md)分步运行。

| 参数 | 行为 |
| --- | --- |
| 无参数或 `--dry-run` | 只读检查运行环境，不安装、不联网、不写状态 |
| `--core` | 用户目录安装 CLI，引导 ChatGPT OAuth，安装本机 Gateway 服务 |
| `--weixin` | 安装腾讯插件、扫码登录、重启 Gateway、检查状态 |
| `--apply` | 连续执行上述两阶段，仍需本人授权和扫码 |
| `--status` | 查询服务、模型和微信账号，不执行安装 |

默认版本见 [config/versions.json](config/versions.json)。版本变更先在分支上同步更新测试。脚本不会自动升级已安装的 CLI。所有真实数据、扫码凭据、OpenClaw 配置和日志留在设备上。不要把它们放入仓库、工单或 CI。

## 本地测试

依赖 Bash、Node 24、ShellCheck、Bats Core 1.10+、Python 3、jsonschema 4.18+ 和 markdownlint-cli2 0.24.2。安装后运行 `bash tests/check.sh`。模拟测试把 HOME、CLI 和系统命令隔离在临时目录中，不登录真实账号。CI 另用 Gitleaks 扫描当前工作树。

## 上游资料

- [OpenClaw 树莓派安装](https://docs.openclaw.ai/install/raspberry-pi)
- [OpenAI 订阅认证](https://docs.openclaw.ai/providers/openai/setup)
- [腾讯微信插件](https://github.com/Tencent/openclaw-weixin)
