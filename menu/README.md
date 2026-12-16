# 微信只读菜单

启用 family-menu 后，绑定账号可在微信私聊发送「菜单」「下周二午餐」「12月22日便当吃什么」「12月21日晚餐」。回复含北京时间的同步时间。无日期的“菜单”展示当前已授权周，其他未指定日期的餐次查询默认今天。周几以北京时间为准。未覆盖的日期和待定餐次不推测。仅支持一个周菜单页，换周需由管理员更换页面授权与 page 文件。

## 同步与权限

在树莓派使用无登录权限的 menusync 账户。其私有目录 /var/lib/menusync 设为 0700。文件 page 为已授权页面的 32 位无连字符 ID，key 为内部集成密钥，权限 0600。授权范围由部署者管理。即使集成允许更新内容，当前同步程序也只使用固定页面的 GET 接口。微信账户不能读取密钥，只可读取导出文件。禁止将真实密钥、菜单、聊天记录或账号标识加入仓库。

将 sync.py 安装到 /usr/local/lib/wechat-menu/，使用 root 所有的代码和 systemd 单元。/var/lib/wechat-menu 的所有者为 menusync，组为机器人的专用组，权限 2750，导出文件为 0640。定时器每五分钟读取一次 Notion，仅 GET 页面元数据、顶层块及第一张周菜单表。页面标题须含周一与周日的 ISO 日期，表头为餐次和七列“周一 · 21”等。仅导出早午晚餐及相关说明。便当关联要求说明明确且前晚和次日菜名一致。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now wechat-menu.timer
sudo systemctl start wechat-menu.service
systemctl show wechat-menu.service -p Result -p ConditionResult
```

缺少密钥会跳过刷新。读取或校验失败时保留最近有效版本，超过 15 分钟提示缓存。撤销菜单时应停用定时器并移除导出文件，撤销 Notion 集成本身不会清空本机缓存。

## 插件与验证

v0.3.0 起先按[家庭成员部署说明](../docs/family.md)完成 prepare，再安装当前插件。缺少成员登记或私聊路由不匹配时拒绝访问。

在服务账户下从仓库根目录执行。更新前核对本地插件源码。插件在 reply_dispatch 处理查询，校验渠道和已绑定用户，不向模型提供通用 Notion 工具。普通聊天继续沿用原来的模型。

```sh
node --test menu/test.mjs
python3 -B menu/test_sync.py
openclaw plugins install --force --accept-capabilities ./menu/plugin
openclaw plugins inspect family-menu --runtime
openclaw config set messages.visibleReplies automatic
systemctl --user restart openclaw-gateway
# 等待 Gateway 和微信监控完成初始化后再检查状态。
bash scripts/setup.sh --status
```

本实例使用自动送达最终回复。Codex 的默认私聊模式可能只允许消息工具发言，导致插件查表成功但不发送。若日志出现 delivery suppressed，检查消息送达策略。

在微信查询相邻的晚餐与便当，核对来源和同步时间。查看服务日志中的 menu: read-only lookup 可确认由插件应答。停用方法为 openclaw plugins disable family-menu，并由管理员执行 sudo systemctl disable --now wechat-menu.timer。
