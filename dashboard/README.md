# Home AI 家庭看板

看板沿用 Home AI 原型界面，读取树莓派 PostgreSQL 中已同步的共享菜单、食材余量和最新菜谱。全程只读，浏览器只保存主题偏好。无预算、个人饮食、私有草稿、评分、聊天或模拟数据。

## 使用

- 点击日期查看已有菜单，默认优先选择今天，其次为下个有安排的日期。过期菜单仍显示其原始日期。
- 库存按实存量显示，未盘点不当作零。仅按已登记补货线比较，不扣预留、不叠加在途。按微信库存指令进行实际修改。
- 按菜名或结构化食材搜索，展开步骤与用量来源。家庭版本优先于同名 Notion 菜谱。
- 点击刷新重新读取数据库。菜单和库存由已有同步任务约每 15 分钟更新。菜谱在微信确认后刷新可见。

## 安装

前置条件为已部署家庭数据库、菜单与库存同步任务、菜谱来源迁移 v058。
在树莓派仓库根目录以获授权的 SSH 用户执行以下命令。

```bash
sudo apt-get install --no-install-recommends python3-fastapi python3-uvicorn python3-psycopg
sudo bash dashboard/install.sh "$(id -un)"
bash dashboard/check.sh
```

服务只使用 systemd Unix 套接字，权限为 0600。数据库使用独立的 hub_view 角色及本地 peer 认证，仅授予共享字段查询权限。异机恢复数据库时需先创建该角色以恢复权限。更新已部署的网页或服务请重新运行安装命令，若切换套接字所有者还需重启套接字和服务。

在已验证主机密钥的客户端建立隧道，将占位符替换为登录用户名和主机名。

```bash
ssh -N -T -o ExitOnForwardFailure=yes -L 127.0.0.1:18088:/run/home-ai.sock USER@HOST
```

在同一台受信任的电脑访问 <http://127.0.0.1:18088/>。关闭 SSH 即断开。隧道开启期间本机其他进程也能访问，请勿将端口转发至公网或共享设备。看板没有独立的网页登录功能。

## 许可

图标和食材插图的许可见 [icons-license.txt](icons-license.txt)。
