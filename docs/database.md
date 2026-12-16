# v0.5.1 家庭数据库

## 阶段和边界

本版创建 PostgreSQL 17 基础表、权限、迁移和备份。微信服务仍走原有接口，Notion 继续管理实存，SQLite 继续记录库存事件，个人记餐保留在各自目录。尚未导入 Notion。迁移入口使用 Alembic 和 SQLAlchemy，运行时经本机 Unix 套接字连接。FastAPI 在引入业务接口时再部署。

| 领域 | hub 表 | 约束 |
| --- | --- | --- |
| 成员与个人数据 | member、preference、meal、recipe_rating | 成员身份来自服务端，个人表启用行级策略 |
| 食材与营养 | ingredient、ingredient_alias、nutrition | 区分克、毫升、个、枚，营养值可未知 |
| 菜谱与菜单 | recipe、recipe_version、recipe_item、cooking_batch、menu_entry | 菜谱按版本引用，便当可复用同一批次 |
| 库存 | stock_lot、stock_event、reservation | 余量为 NULL 表示未盘点，按事件和批次去重 |
| 采购与账本 | purchase、purchase_item、ledger | 在途和实收分开，金额单位为分 |
| 同步 | sync_map、sync_checkpoint | 记录来源、版本、摘要、删除状态和同步进度 |

hub_owner 管理迁移和备份，hub_app 只授予必要的业务读写权限，不能创建表、修改历史流水或管理成员。个人数据查询必须在事务内用参数绑定执行 `SELECT set_config('hub.member_id', :member_uuid, true)`，UUID 仅取自已验证的成员映射。未设置时默认看不到个人记录。应用角色能设置会话变量，因此需信任后端，不能向用户开放 SQL。管理员仍可访问底层数据。

## 部署到新的专用实例

适用 Debian 13、PostgreSQL 17、系统自带 Python。仅在专用新实例初始化，已有集群需单独评审权限、端口、备份和容量。请勿将数据库、家庭数据、令牌或归档提交到仓库。

```bash
sudo apt-get install --no-install-recommends postgresql-17 python3-psycopg python3-sqlalchemy alembic
pg_lsclusters
```

配置 17/main 的 listen_addresses 为空字符串，用 peer 鉴别本机用户。启用数据页校验时需离线，先确认该集群没有其他业务。保留 fsync、full_page_writes 和 synchronous_commit。新集群参考配置如下。

```bash
sudo pg_conftool 17 main set listen_addresses ""
sudo pg_conftool 17 main set max_connections 30
sudo pg_conftool 17 main set checkpoint_timeout 15min
sudo pg_conftool 17 main set wal_compression on
sudo pg_ctlcluster 17 main stop
sudo -u postgres /usr/lib/postgresql/17/bin/pg_checksums --enable -D /var/lib/postgresql/17/main
sudo pg_ctlcluster 17 main start
```

以下仅执行一次，创建无密码、无交互登录的本机账号及同名数据库角色。

```bash
for role in hub_owner hub_app; do
    sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$role"
    sudo -u postgres createuser --no-createdb --no-createrole --no-superuser "$role"
done
sudo -u postgres createdb -O hub_owner -T template0 -E UTF8 familyhub
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d familyhub <<'SQL'
REVOKE ALL ON DATABASE familyhub FROM PUBLIC;
GRANT CONNECT ON DATABASE familyhub TO hub_app;
ALTER DATABASE familyhub SET timezone='Asia/Shanghai';
ALTER ROLE hub_app SET search_path=hub,public;
ALTER ROLE hub_app SET statement_timeout='15s';
ALTER ROLE hub_app SET idle_in_transaction_session_timeout='30s';
SQL
```

在仓库根目录运行下列部署命令。安装脚本在迁移前后分别备份，数据库初次部署前的归档可能没有业务表。每次更改表结构都增加迁移文件，初始迁移禁止直接降级删除数据。

```bash
sudo bash database/install.sh
systemctl list-timers familyhub-backup.timer
sudo ls -l /var/backups/familyhub
```

## 备份与恢复演练

每天北京时间 03:15 以 hub_owner 运行 pg_dump，自定义压缩格式。归档全量读取后生成 SHA-256 校验文件。本地保留约 14 天及最近两份，补跑错过的定时任务。监控最近成功时间、空间和服务退出状态。备份仅覆盖 familyhub 数据库，角色和服务由前述配置重建。现有 Notion、SQLite、JSON、聊天和密钥不在此归档范围。

```bash
sudo systemctl start familyhub-backup.service
sudo journalctl -u familyhub-backup.service -n 12
sudo bash /opt/familyhub/db/verify.sh <归档文件名>
```

执行时将占位符整体替换为实际文件名。仅验证来源可信的归档。脚本检查摘要，在随机命名的临时库恢复，升级到当前版本，插入虚构记录并检查隔离和约束，退出时清理临时库。不会覆盖活动数据库。恢复业务时另建新库，核对版本、总量、抽样余额和成员授权，暂停写入并确认切换后再启用，保留旧库供回退。

同卡归档无法应对整卡损坏。另行保存归档与校验文件到有访问控制的独立设备，定期演练回传恢复。正式切换前需安排自动异盘备份、容量告警和业务对账。后续可迁至 SSD。
