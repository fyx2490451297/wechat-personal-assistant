# Home AI 家庭看板

看板沿用 Home AI 原型界面，读取树莓派 PostgreSQL 中已同步的共享菜单、食材余量和最新菜谱。全程只读，浏览器只保存主题偏好。无预算、个人饮食、私有草稿、评分、聊天或模拟数据。

## 使用

- 点击日期查看已有菜单，默认优先选择今天，其次为下个有安排的日期。过期菜单仍显示其原始日期。
- 库存按实存量显示，未盘点不当作零。仅按已登记补货线比较，不扣预留、不叠加在途。按微信库存指令进行实际修改。
- 按菜名或结构化食材搜索，展开步骤与用量来源。家庭版本优先于同名 Notion 菜谱。
- 点击刷新重新读取数据库。菜单和库存由已有同步任务约每 15 分钟更新。菜谱在微信确认后刷新可见。

## 系统监控

在侧栏打开「系统监控」，或在看板地址末尾加 `#monitor`。监控页可独立于家庭数据库读取。点击指标卡片切换趋势，点击服务行查看该服务的 CPU 与内存历史。服务表按内存或 CPU 排序，也可在趋势下拉框选择当前没有运行的服务。

- 每 15 秒检查整机和服务，运行超过 45 秒没有新数据时显示延迟。CPU 按上个间隔的整机时间计算，启动首次采样间隔约一秒。按进程编号及启动时间比较两次采样，短暂运行或刚启动的进程可能未计入 CPU 使用率。
- 整机已用内存按 MemTotal 减去 MemAvailable 计算。交换空间是逻辑用量。服务按进程常驻内存 RSS 相加，共享内存可能被重复统计。仅展示预先指定的服务，不传输进程命令、路径或用户标识。
- 温度读取 CPU 热区。磁盘显示根分区，文件系统保留空间不计入普通用户可用空间。数据不可用时显示缺失。
- 历史每分钟保存一个采样点，保留 30 天。近 1 小时显示原始点，24 小时、7 天、30 天分别按 5 分钟、30 分钟、2 小时分组。显示采样均值和峰值，未采到的瞬时峰值不会被补算。时间为北京时间。
- 独立服务 `home-ai-monitor.service` 写入 `/run/home-ai-monitor/current.json` 与 `/var/lib/home-ai-monitor/history.db`，看板只读。无需给 Web 服务增加系统管理权限。系统监控数据不包含在家庭 PostgreSQL 备份内。

## 安装

前置条件为已部署家庭数据库、菜单与库存同步任务、菜谱来源迁移 v058。
在树莓派仓库根目录以获授权的 SSH 用户执行以下命令。

```bash
sudo apt-get install --no-install-recommends python3-fastapi python3-uvicorn python3-psycopg
sudo bash dashboard/install.sh "$(id -un)"
python3 -B dashboard/test_metrics.py
bash dashboard/check.sh
```

服务只使用 systemd Unix 套接字，权限为 0600。数据库使用独立的 hub_view 角色及本地 peer 认证，仅授予共享字段查询权限。异机恢复数据库时需先创建该角色以恢复权限。更新已部署的网页或服务请重新运行安装命令，若切换套接字所有者还需重启套接字和服务。

在已验证主机密钥的客户端建立隧道，将占位符替换为登录用户名和主机名。

```bash
ssh -N -T -o ExitOnForwardFailure=yes -L 127.0.0.1:18088:/run/home-ai.sock USER@HOST
```

在同一台受信任的电脑访问 <http://127.0.0.1:18088/>。关闭 SSH 即断开。隧道开启期间本机其他进程也能访问，请勿将端口转发至公网或共享设备。此入口仅供本机使用。

## 家人远程访问

已开通的两位成员分别私聊微信机器人发送「家庭看板」。打开回复中的 HTTPS 地址，在登录页输入自己的十位登录码。不要转发验证码。临时域名可能变化，重连后请重新获取地址。登录码五分钟内有效，重新获取会替换旧码。会话最长十二小时。网页退出当前浏览器，微信发送「退出家庭看板」可撤销本人全部会话。移除成员时同步移除两端白名单并重启服务以清除会话。

公网入口由独立 cpolar 隧道和带验证的 FastAPI 服务提供。只允许转发到该验证服务。不要公开 SSH 套接字、数据库、OpenClaw 网关或 cpolar 管理端。HTTPS 在 cpolar 终止，该服务属于受信任的代理。

1. 确保已部署本地看板与微信插件，配置独立的 /etc/home-ai/tunnel.yml，仅 root 可读。使用本机 cpolar 凭证和单独的 homeview 隧道，区域 cn_top，协议 http，后端 127.0.0.1:18083，bind_tls 为字符串 true，inspect 为 false。不要把配置文件提交到仓库。
2. 运行 `sudo bash dashboard/publish.sh`，安装微信插件更新并重启网关。专用隧道从 systemd 凭据读取配置。更新隧道配置后重启 home-ai-tunnel。
3. 检查 /run/home-ai-tunnel/origin 和登录页。未登录请求 /api/home 必须为 401。只下线远程看板可运行 `sudo systemctl disable --now home-ai-tunnel.service`。本地 SSH 入口和其他隧道不受影响。

## 许可

图标和食材插图的许可见 [icons-license.txt](icons-license.txt)。
