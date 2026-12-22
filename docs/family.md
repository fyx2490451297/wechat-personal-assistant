# v0.3.0 家庭成员私聊

一个 Gateway 运行多个腾讯微信账号。每位成员用自己的微信扫码，拥有独立的 Agent、工作区、会话数据库和 Codex 目录。共享菜单来自同一个只读文件。普通微信群暂不支持。此版本不写入库存、个人饮食记录或 Notion。

## 首次升级

从已完成 v0.2.0 的单账号部署升级，在服务用户的交互式登录环境中执行，保留原 main、个人工作区及会话。需要 Node 24、OpenClaw 2026.12.12 和腾讯插件 2.4.10 的 npm 安装。操作前备份本机配置和账户目录。请勿提交或发送备份、二维码和任何真实标识。

```sh
export PATH="$HOME/.local/bin:$PATH"
bash scripts/family.sh prepare family-01
openclaw plugins install --force --accept-capabilities ./menu/plugin
systemctl --user restart openclaw-gateway
# 等待服务与微信通道就绪
bash scripts/setup.sh --status
```

prepare 不发起扫码。初次运行将当前唯一微信登记到 main，创建独立成员空间并设置私聊隔离，限制会话仅 self，关闭普通跨 Agent 访问和文本管理命令。Codex 使用 agent 级目录，默认继承主账号的模型认证与额度。待绑定成员仅允许 session_status，首位家人绑定后另允许天气、搜索、网页读取和家庭只读查询工具 household_weather、household_search、household_read、household_lookup。共享实例提供应用层隔离，操作系统管理员仍能读取底层数据，不能作为相互不信任用户的强安全边界。

## 新增与解绑

```sh
bash scripts/family.sh status
bash scripts/family.sh pair family-01
# 新成员本人扫码后，管理员在终端输入 family-01 确认
# 等待 Gateway 重启及微信通道恢复
bash scripts/setup.sh --status
```

仅在受控终端显示二维码。不得将二维码转发给不确定的对象。不要直接执行通用 channels login 添加家庭成员。管理员确认后先配置专属路由，再注册到腾讯账号索引。状态为 pending 表示尚未接入，active 表示已登记，在线情况由 setup.sh --status 检查。检查同时要求在线账号与已登记成员完全一致。后续成员使用新的代号，例如 family-03，分别执行 prepare 和 pair。代号使用 family- 加 2 至 24 位小写字母或数字。

如需本机解绑，运行 `bash scripts/family.sh remove family-01`。该命令停用成员、取消本机索引、清理腾讯插件本地凭据和路由，保留独立的历史及偏好目录，不复用旧代号。微信侧授权由本人另行管理。若重启中断，先检查本机状态，不要重复扫码。确认成员登记文件和凭据仍一致后可运行 `bash scripts/family.sh repair` 重建登记路由并重启。手动修改过其他微信路由的部署需先核对冲突。

## 家庭验收

1. 两人各自发送「22日便当」，核对同一菜单和来源。待定餐次不推算。
2. 两人分别发送「记住偏好：清淡」和「记住偏好：微辣」，再发「我的偏好」。各自只能看到自己保存的值。「清除偏好」只清除本人当前设置，不删除已有对话历史。
3. 两人分别在普通对话中发送不同测试短语，追问各自的短语。交叉询问不得透露对方内容。偏好功能仅显式存取单条文本，不做自动画像。
4. 重启后复查两条私聊、偏好和账号状态。解绑仅在成员同意时实测。

通过 `bash tests/check.sh` 离线检查。模拟扫码使用一次性目录和虚拟服务，不访问真实微信或修改部署。

## 对话插件升级

1. 先备份现有插件、配置和工作区。按[菜单插件部署说明](../menu/README.md#插件与验证)安装完整插件目录，确认清单中有 `household_lookup`。
2. 将主账号 `tools.alsoAllow` 中原有条目保留，追加 `household_lookup`。首位已绑定成员的 `tools.allow` 也追加该项。后续成员管理脚本会维护首位成员的清单，主账号继续由管理员维护。
3. 将[家庭助手指引](../family/assistant.md)合并到主账号和首位已授权成员各自的工作区 AGENTS.md，保留独立的隐私规则和已有偏好。不要覆盖整个工作区或把真实资料提交到 Git。
4. 执行 `openclaw config validate` 后重启网关。用两个账号分别测试「今晚吃什么？只有十分钟，想吃清淡点」和「第二个换个简单的」，确认先查询再回答。另测 `/menu` 快查。不要用真实写入操作做冒烟测试。

家庭查询只接受预设主题，每次最多五项。查询时重新校验微信私聊、账号绑定和成员身份。模型只能读取授权摘要，库存变更和记餐确认仍通过用户指令处理。
