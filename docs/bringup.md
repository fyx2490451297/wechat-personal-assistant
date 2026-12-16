# v0.1.0 部署与验收

## 边界

微信插件主动长轮询。Gateway 只绑定本机，使用用户级 systemd。脚本不改 SSH、防火墙、Jenkins 或端口映射。仅用全新独立账户，避免继承旧的模型配置、凭据或其他渠道。网络需能访问 npm、OpenAI、微信服务。预检不会测试这些外部服务。2 GiB 磁盘余量是本项目的预检下限，建议预留更多空间。

## 分步操作

1. 运行 README 中的预检。若缺少 Node.js，请按上游树莓派文档安装 Node 24 LTS。确认 `node -p process.arch` 为 arm64。若用户级 systemd 不可用，先检查登录会话，不要改用 sudo 执行部署脚本。
2. 执行 `bash scripts/setup.sh --core`。使用本机 Gateway、ChatGPT/Codex 订阅 OAuth 和支持图文的单一 OpenAI 模型。不要填 API Key，不选备用模型。远程终端按 CLI 指示在本人浏览器完成授权，回调内容仅粘贴回发起授权的终端。
3. 用 `openclaw models status` 复核实际提供商和凭据。在 `openclaw tui` 中发一句测试消息并确认回复。无可用额度或认证失败时先停止，避免切换计费方式。
4. 执行 `bash scripts/setup.sh --weixin`。检查包名及版本，阅读插件授权提示后用本人微信扫码。脚本设置独立私聊会话和 minimal 工具配置。会话隔离无法证明对方身份，确认插件实际接收范围前只用无敏感内容的测试账号，不接入业务工具。
5. 运行 `bash scripts/setup.sh --status`。启动后如服务暂未就绪，稍后单独重试状态检查。CLI 检查只核对本地配置、OAuth 状态和通道运行情况，不能证明真实消息可达。

## 验收清单

记录系统、Node、CLI、插件版本和测试结果。只提交脱敏结论。

- [ ] 微信发送随机短语，收到符合内容的回复，并在下一条追问中正确复述。
- [ ] 发一张无个人信息的图片，验证识别内容。连续发两张不同图片，记录合并或分次处理表现。
- [ ] 确认陌生账号无法使用私人助手，工具无任意命令、敏感文件或业务写入权限。
- [ ] 执行 `openclaw gateway restart` 后重新收发。验证退出 SSH、设备重启和网络恢复后能否继续使用，必要时检查用户服务及 linger 状态。不要在只有远程连接时主动断网。
- [ ] 再跑一次部署，确认没有重复安装、重复扫码或改动其他服务。本人完成上述验证后再合并。

## 故障与恢复

- 缺少网络访问或 npm 安装失败时检查代理、DNS、剩余空间及本地安装目录。保留 TLS 验证。
- 如果检测到现有配置，脚本会停止。请使用独立新用户，或先核对原配置再手工恢复。不要删除原有凭据。若首次向导已经写入配置但未完成，先手动完成向导并核实健康状态，在确认属于本次安装后才恢复对应阶段标记。
- 安装记录在 `~/.local/state/wechat-personal-assistant/`，真实配置在 `~/.openclaw/`。安装插件中断时用 `openclaw plugins inspect openclaw-weixin` 核对。确定未安装时仅移除本项目的 `installing` 标记后重试；若已安装，核对来源和版本后将对应版本号写入 `plugin` 标记。标记只用于恢复，不是运行状态证明。
- 登录取消后重跑 `--weixin`。若已经绑定但仍然提示登录，先查 `openclaw channels status`，避免重复绑定。已登录但失效时用 `openclaw channels login --channel openclaw-weixin` 重新授权，再重启 Gateway。
- 状态检查失败时分别检查 `openclaw gateway status`、`openclaw models status` 和 `openclaw channels status --probe`。不要把原始输出贴到公开 PR。要暂停本次实例可执行 `openclaw gateway stop`，保留配置用于排查。
