# WeChat Personal Assistant

面向 Raspberry Pi 5 的私人微信助手。v0.1.0 开发目标是通过腾讯微信插件与 OpenClaw 使用 ChatGPT 订阅完成对话。树莓派实机验收待完成。饮食、库存、收支和 Notion 写入留在后续版本。

## 快速开始

在 64 位 Raspberry Pi OS 的独立普通用户下运行。请先安装 ARM64 Node.js 24 LTS（至少 24.16.0）、npm、Git 和 util-linux，确保用户级 systemd 正常。不要使用 Jenkins 服务账号。

```bash
git clone -b feature/openclaw-bringup https://github.com/fyx2490451297/wechat-personal-assistant.git
cd wechat-personal-assistant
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
