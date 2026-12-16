# v0.5.2 Notion 单向导入

## 范围

同步使用现有菜单服务的 page 和 inventory-source 配置，只读已授权的食材数据源和当前周菜单页。服务每约 15 分钟完整枚举来源、比较来源版本和内容摘要，只有变化的映射才更新。来源按页分开，换周保留过去的周记录，新增周须先配置菜单页。未接入私人实吃记录、订单、账本和聊天内容。原微信的菜单、库存和记餐路径不变，严禁在本地镜像同时记库存流水。

- 显式区分未盘点和零。每项实存按来源合计，不能据此推断批次或保质期。日期按来源日历日保存。
- 周菜单、外购饮料及菜谱关联写入关系表。计划热量和营养评价保留为周来源快照，缺餐和待定不填推测值。每晚组合拆成单道菜，明确指定的隔日便当复用同一组做法。菜谱按来源周及位置映射，跨周同名归并留待菜谱库建设。
- 图片版做法使用人工校对的转录文件，数据库保留步骤、图块引用和校验信息，不保留临时签名地址。没有来源依据的份数允许为空。组合配料原文放入来源说明，尚未折算为每道菜的标准用料。
- 数据源、外部键、内容摘要、编辑时间和软删除标记写入 hub.sync_map。读取当前有效数据请通过 hub.notion_active 按 entity 和 local_id 关联业务表。缺行只标记删除，基础表保留历史。空清单、形态不匹配或主键冲突时整次事务失败，先检查来源，不清空数据库。若更换整个数据源，旧的 source 仍保留，查询须限定 source。

## 部署及运维

先完成[数据库基础部署](database.md)与[库存配置](inventory.md)。菜单服务用户仅在导出阶段读取密钥，私有管道把白名单字段传给 hub_app。原始内容、凭据、转录文件和备份禁止加入 Git。

```bash
sudo bash database/install.sh
sudo bash /opt/familyhub/db/sync/test.sh
sudo systemctl start familyhub-import.service
sudo journalctl -u familyhub-import.service -n 8
sudo systemctl enable --now familyhub-import.timer
systemctl list-timers familyhub-import.timer
```

首次运行后再启动一次，来源不变时 changed 和 removed 应为 0。生产导入在单个事务里回读核对食材、余量、日期、菜单、菜谱与关联，日志只输出统计。测试脚本在独立临时库模拟增量、缺行、幂等、回滚和便当。服务遇到错误暂停当次导入，下次定时重新检查。需要停用时执行 `sudo systemctl disable --now familyhub-import.timer`，等待在途任务结束，保留数据库供核对。

## 版式与恢复

当前适配七天横向表、可选第二张营养表和已核实的周五两道菜三步文字布局。其他版式需先校对提取规则。图片文字不会由定时任务自动识别。每个有转录的页面需在 `/var/lib/menusync/recipe-cards/<32位页面ID>` 放置仅 menusync 可读的 JSON。字段为 block（图片块 UUID）、edited（源编辑时间）、sha256（校对时的图片摘要）、note（共用提示）、dinners（四晚，每晚为若干 [菜名, 步骤数组]）。定时任务核对图片块 ID、编辑时间及菜单菜名，变动后须人工复核。换周若无转录文件，不推断图片内容。

备份服务覆盖数据库中的转录和来源快照。重新部署时单独恢复私有配置和转录文件；可从周快照的 card 和 recipes 重建转录内容。首次导入完成后启动 familyhub-backup.service 并按数据库说明演练恢复。含真实数据的备份应存放在有访问限制的独立设备。
