# v0.5.3 标准食材与营养参考库

来源为 Food Standards Australia New Zealand 发布的 [Australian Food Composition Database Release 3](https://www.foodstandards.gov.au/science-data/food-nutrient-databases/afcd/data-files)。
导入 Food details 和 Nutrient profiles 两个原始工作簿。中文名称为本项目对照，采用精确匹配。
原始名称、分类代码、分析部位、未分析部位、取样说明和主要数据生成方法保存在库中。
Analysed 是主要数据来源，单个字段仍可能由发布方估算或补值。参考值不代表自家食材实测值。

## AFCD 核对结果

两个工作簿的 1,588 个编号和原名逐一相符。以下编号暂不入库，待发布方澄清。

- F003018、F002513 的分类代码不同。
- F001972、F009464 的主要数据生成方法不同。

可查询 1,584 条参考记录，其中 159 条有中文标准名。
在 hub.food_catalog 中按 food_key 或 description 搜索其余记录。字段 category 是源表的 AUSNUT 分类代码。
名称映射在 database/names.txt，每行依次是官方编号、中文标准名和可选别名。

## 口径

- 只读每 100 克表。能量含膳食纤维，保留 kJ，展示 kcal 按 kJ ÷ 4.184 换算。可利用碳水选不含糖醇列。蛋白质、脂肪、可利用碳水和纤维用克，钠用毫克。
- 空白保留 NULL。来源给出的零保留为零。未知名称、负重量或缺失重量不返回营养结果。
- 只对明确称量的可食克数计算。库存中的枚、个、毫升、带骨毛重不能直接作为参数。分析部位的百分比是来源说明，不能直接用来扣库存。
- 中文简称有默认形态，查询时先核对标准名，例如鸡蛋对应生全蛋去壳部分。生熟、品种和带皮情况不明确时请用更具体的名称。
- 参考库独立于 Notion 镜像。stock_food 是候选对照，包含历史记录。查看现有库存需同时关联 notion_active。暂不切换微信记餐、库存写入或菜单服务。

## 导入和复验

在树莓派安装 python3-openpyxl 和原有数据库依赖。将两份原件放在 hub_owner 可读的目录，按下列顺序运行。
工作簿和数据库备份不进入 Git。脚本锁定两个文件的 SHA-256，按 Public Food Key 对照身份，任一差异回滚。
更换版本需要复核字段和中文映射。重复导入会核对全表，不覆盖已有差异。

```bash
sudo bash database/install.sh
cd /opt/familyhub/db
sudo bash test_catalog.sh /path/details.xlsx /path/profiles.xlsx
sudo -u hub_owner python3 -IB catalog.py familyhub /path/details.xlsx /path/profiles.xlsx
sudo systemctl start familyhub-backup.service
```

在 familyhub 中用只读查询核对来源和可食重量。

```sql
SELECT * FROM hub.food_catalog WHERE standard_name='生全鸡蛋';
SELECT * FROM hub.food_for_weight('西红柿', 150);
SELECT * FROM hub.food_unit(0.5, '千克');
SELECT s.name, s.standard_name, s.edible_part, s.derivation
FROM hub.stock_food s JOIN hub.notion_active a
  ON a.entity='ingredient' AND a.local_id=s.ingredient_id;
```

## v0.5.3.1 中文扩充

新增[中国食物成分表查询平台](https://nlc.chinanutri.cn/fq/)的 61 条家庭参考记录。
两个来源共 220 个中文标准名和 78 个别名。中国平台数据仅供非商业家庭使用，网页原件和营养数据不提交到仓库。
中国平台以采集日标识快照，不推断纸质版次。平台提供的 CHO 放在 reported_cho_g，
available_carbs_g 留空。食部百分比仅供核对。保留平台的空白、Tr、un 和破折号原文，数值列留空。

使用 database/chinese.txt 的首列编号，在平台逐条查阅并保存对应的 foodinfo/编号.html 文件。
首次部署可按下面的命令重建，路径为 hub_owner 可读的独立目录。内容变化会拒绝导入，须核对后另建版本。
中国来源的两个校验值对应名称清单和所用字段的有序摘要，food_page 另存逐页摘要及原始字段。
合并导入同时复验 AFCD，无须单独执行 catalog.py。

```bash
sudo bash database/install.sh
cd /opt/familyhub/db
sudo bash test_catalog.sh /path/details.xlsx /path/profiles.xlsx /path/cn
sudo -u hub_owner python3 -IB chinese.py familyhub /path/cn /path/details.xlsx /path/profiles.xlsx
sudo systemctl start familyhub-backup.service
```

```sql
SELECT name, standard_name, description, detail_url, reported_cho_g, available_carbs_g
FROM hub.food_lookup WHERE name IN ('洋芋','干香菇','鲜香菇','大米');
```
