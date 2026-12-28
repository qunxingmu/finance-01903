# 原始数据与交换格式

2026 年第一季度，业务日期按北京时间当地日历确定。每月从 1 日起到当月最后一天止，日期字段直接按 `YYYY-MM-DD` 读取，无时区换算。1 月 1 日之前余额为零。四店依次为 S01 栖港店、S02 青禾店、S03 云桥店、S04 星堤店。ALL 专指全部门店。

## 输入契约

UTF-8 逗号分隔，首行字段名，列内无引号、逗号、换行。原始行顺序已打乱。`amount_fen` 为正整数分，不含符号。三表共 201 条记录。ID 是字符串，保留连字符与前导零。

| 文件及行数 | 字段 | 业务含义 |
| --- | --- | --- |
| [orders.csv](orders.csv) · 53 | order_id、store_id、store_name | 订单主键、门店编号、门店名。同店编号只有一个名称 |
| | confirmed_on、amount_fen | 确认销售日、销售金额 |
| [refunds.csv](refunds.csv) · 34 | notice_id、refund_id、order_id、store_id | 通知号、退款业务编号、原单号、归属店。多条通知可以指向同一笔退款 |
| | confirmed_on、amount_fen | 确认冲回日、确认退款额。同一业务编号的原单、门店、日期、金额须一致 |
| [payments.csv](payments.csv) · 114 | flow_id、order_id、store_id | 唯一资金流水、原单号、归属店 |
| | paid_on、kind、refund_id、amount_fen | 资金日，in 到账或 out 退款实付，out 须带有效退款号而 in 留空，单次金额 |

先以订单号建索引，再按通知号升序处理退款，最后逐条关联资金流水。订单可对应多笔收款，退款与实付分开入账。通知保留第一条，同号同内容的其余通知记为重复。独立业务未匹配原单时按记录所属门店和日期进入缺单清单，金额贡献为零。跨月到账按有效 in 流水计数，跨月退款按有效退款号计数。跨期比较基准都是原单确认月。关联信息矛盾的记录不能静默覆盖，请提示错误。

## 导出契约

两个文件均为逗号分隔的 UTF-8 文本，可带 BOM。金额列写整数分，不带分组符。`month` 为 YYYY-MM，`scope` 为导出对象 ALL 或单店编号。请按以下顺序组织表头。

### report.csv

```text
month,scope,store_id,opening_fen,sales_fen,refunds_fen,net_sales_fen,received_fen,paid_fen,net_cash_fen,change_fen,closing_fen,duplicates,orphans,late_in,cross_refunds
```

全部模式导出四个店和一行 ALL 合计，单店模式一行。退款、到账、实付在报表中都是正向原额。每个金额字段也对应同名去掉 `_fen` 后缀的可下钻科目。

| 字段 | 映射到业务记录或公式 |
| --- | --- |
| opening_fen | 所选月 1 日之前全部有效记录的应收影响 |
| sales_fen、refunds_fen | 按 confirmed_on 统计当月订单及有效退款 |
| net_sales_fen | sales_fen − refunds_fen |
| received_fen、paid_fen | 按 paid_on 统计当月 in、out |
| net_cash_fen | received_fen − paid_fen |
| change_fen | net_sales_fen − net_cash_fen |
| closing_fen | opening_fen + change_fen |
| duplicates、orphans、late_in、cross_refunds | 当月重复通知、缺失原单、跨月到账、跨月退款，单位为条 |

### details.csv

```text
month,scope,segment,source_id,store_id,order_id,refund_id,date,type,amount_fen,contribution_fen
```

- `segment` 为科目名或提示名。明细中的 `scope` 取被点击对象的范围。点门店行时用该店编号。`source_id` 分别取 order_id、notice_id、flow_id。`store_id` 是该笔记录的实际归属店。`order_id` 与 `refund_id` 保留关联关系，不适用时退款号留空。
- `date` 取该事件自身的确认日或资金日。`type` 为 sale、refund、in、out。`amount_fen` 保留原始金额。`contribution_fen` 默认取应收方向，四类依次为正、负、负、正。仅净收款科目 net_cash 取资金方向，到账为正、实付为负。跳过的记录贡献为零。
- 期初与期末分别导出月初前、截至月末的全部有效记录。其他科目仅导出当月对应事件。提示按记录条数核对。确认退款与实际到账的应收影响取反后才是报表中的正向原额。整条时间线用于说明，关联记录不能反复计入导出。
