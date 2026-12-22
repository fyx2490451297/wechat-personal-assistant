# WeChat Personal Assistant

运行在树莓派上的家庭微信助手。家人分别通过微信私聊使用，共享菜单、菜谱和库存。聊天、个人记餐、偏好和评分按成员隔离。

通过 [Home AI 家庭看板](dashboard/README.md) 查看共享菜单、周五计划、实存量、菜谱和[树莓派系统监控](dashboard/README.md#系统监控)。已授权成员可私聊发送「家庭看板」获取远程网址和一次性登录码。

启用[上海天气早报](docs/web.md#上海天气早报)后，树莓派每天北京时间 07:00 分别向两位已绑定成员推送当前天气、今明两天气温和降水概率。

## 微信常用指令

| 想做什么 | 发送示例 | 使用说明 |
| --- | --- | --- |
| 修改一个餐次 | 把明天晚餐改成番茄炒蛋 | [预览与确认](menu/README.md#修改一个餐次) |
| 组合库存变更 | 买了十个鸡蛋，用了三个鸡蛋 | [自然语言草稿](docs/inventory.md#自然语言草稿) |
| 查询已有菜单 | 今天晚餐吃什么 | [Notion 菜单](menu/README.md) |
| 管理私人和家庭备忘 | 家庭备忘(7天)：周末聚餐 | [备忘与摘要](docs/family.md#备忘与摘要) |
| 保存个人偏好 | 请记住，我不吃香菜 | [偏好管理](docs/family.md#个人偏好) |
| 记录自己的饮食 | 记餐帮助 | [个人记餐](docs/meals.md) |
| 从文字、截图或公开链接整理菜谱 | 菜谱导入帮助 | [AI 辅助录入](docs/recipes.md#ai-辅助录入) |
| 维护家庭菜谱 | 菜谱帮助 | [菜谱与营养](docs/recipes.md) |
| 校准实存、核对在途和流水 | 盘点冰箱、鸡蛋库存流水 | [库存管理](docs/inventory.md) |
| 按人数预览和扣料 | 做饭 菜名 3人 | [做饭确认](docs/recipes.md#按菜谱扣库存) |
| 规划下周与采购 | 智能排餐、下周采购、周五菜单、采购建议 | [周计划](docs/planning.md) |
| 联网搜索、读网页和查询天气 | 上海博物馆最近有什么展、第二个结果讲了什么、安徽旌德明天会下雨吗 | [联网查询](docs/web.md) |

排餐和查询不会扣库存。做饭时先核对整锅实际用量，再由发起人确认。便当已计入原锅，不要重复出库。

## 快速开始

在 64 位 Raspberry Pi OS 的独立普通用户下运行。请先安装 ARM64 Node.js 24 LTS（至少 24.16.0）、npm、Git 和 util-linux，确保用户级 systemd 正常。不要使用 Jenkins 服务账号。请在包含本版本的项目根目录运行以下命令。

```bash
export PATH="$HOME/.local/bin:$PATH"
bash scripts/setup.sh --dry-run
```

预检通过后按[部署与验收](docs/bringup.md)分步运行。

| 参数 | 行为 |
| --- | --- |
| 无参数或 `--dry-run` | 只读检查运行环境，不安装、不联网、不写状态 |
| `--core` | 用户目录安装 CLI，引导 ChatGPT OAuth，安装本机 Gateway 服务 |
| `--weixin` | 安装腾讯插件、扫码登录、重启 Gateway、检查状态 |
| `--apply` | 连续执行上述两阶段，仍需本人授权和扫码 |
| `--status` | 查询服务、模型和微信账号，不执行安装 |

默认版本见 [config/versions.json](config/versions.json)。版本变更先在分支上同步更新测试。脚本不会自动升级已安装的 CLI。所有真实数据、扫码凭据、OpenClaw 配置和日志留在设备上。不要把它们放入仓库、工单或 CI。

## 家庭服务

完成基础接入后，按[家庭成员绑定](docs/family.md)分别扫码。部署[本地数据库和备份](docs/database.md)，配置[Notion 同步](docs/notion-import.md)及[标准食材库](docs/catalog.md)，再启用菜谱、库存和周计划服务。

## 本地测试

依赖 Bash、Node 24、ShellCheck、Bats Core 1.10+、Python 3、jsonschema 4.18+ 和 markdownlint-cli2 0.24.2。安装后运行 `bash tests/check.sh`。模拟测试把 HOME、CLI 和系统命令隔离在临时目录中，不登录真实账号。CI 另用 Gitleaks 扫描当前工作树。

## 上游资料

- [OpenClaw 树莓派安装](https://docs.openclaw.ai/install/raspberry-pi)
- [OpenAI 订阅认证](https://docs.openclaw.ai/providers/openai/setup)
- [腾讯微信插件](https://github.com/Tencent/openclaw-weixin)
