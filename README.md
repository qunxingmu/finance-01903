# 一笔跨月退款去哪了

**#01903　·　B1 Visual Coding　·　财务报表数据看板　·　困难**

栖港店三月已经把退款付给顾客，期末应收为何还在增加？用四家虚构门店的 201 条记录，还原确认、收款和退款的不同时间。点开应收瀑布图里的每一步，能看到金额从哪张单据来、如何计入当月，以及哪些记录被跳过。

![三月全部门店的销售与收款对账](rubric/evidence/overview.png)

## 分发方式

| 目录 | 内容 | 使用者 |
| --- | --- | --- |
| [brief](brief/README.md) | 一份月结委托、两轮需求澄清、R01–R09 | 实现者和评测者 |
| [inputs](inputs/README.md) | 原始订单、退款通知、实收实付及字段字典 | 实现者和评测者 |
| [reference](reference/index.html) | 原生 HTML、CSS、ES 模块、SVG 参考成品 | 评测者 |
| [rubric](rubric/README.md) | 18 条是非判据、手算、独立复算、截图与测试证据 | 评测者 |

独立发题时仅复制前两个目录并保留相对路径。参考答案、评分表、截图、根文档和清单留在评测端。题面模拟工程实践，不含真实客户或财务数据。

## 在本地运行

下载完整仓库并解压，进入包含本文件的根目录。使用 Python 3.12 与 Chrome。无需构建、安装前端包、连接外部服务或配置密钥。以下 `python3` 代表 Python 3.12，也可直接使用 `python3.12`。

```sh
python3 rubric/check.py --inputs inputs
python3 -m http.server 8000 --bind 127.0.0.1
```

在 Chrome 打开 [本地参考页](http://127.0.0.1:8000/reference/)。请保留服务运行，直接双击 HTML 会影响模块和 CSV 加载。关闭时在终端按 Ctrl+C。若端口已占用，可把命令和网址中的 8000 一起更换。

1. 默认查看三月全部门店。从门店表点击「栖港店」，核对期初 120 元、净销售 280 元、净收款 240 元、期末 160 元。
2. 选中瀑布图「确认退款」。原单 O-1002 于二月完成销售和收款，三月收到两条通知，只有一条冲减销售。三月实付再把这笔差额抵消。
3. 打开「实际到账」搜索 O-1003。这笔销售 300 元，三月只收了 80 元和 60 元。尚欠 160 元，超过当月补收的旧款 120 元，应收增加了 40 元。
4. 从栖港店三月导出报表。点「跨月退款」导出本项全部。把两个下载文件放在仓库根目录，在第二个终端核对。

```sh
python3 rubric/check.py --inputs inputs --actual report.csv
python3 rubric/check.py --inputs inputs --details details.csv --month 2026-03 --scope S01 --segment cross_refunds
python3 rubric/integrity.py
```

第一条对照下载报表，第二条逐行检查跨月退款，最后一条核对分发文件指纹并在临时目录重建数据和预期结果。随附的实测样例与重跑方法见 [验收说明](rubric/README.md)。核心前端只读取三张 CSV，不依赖评分表或预期值。

[筛选后](rubric/evidence/filtered.png) · [单据时间线](rubric/evidence/trace.png) · [窄屏](rubric/evidence/narrow.png) · [实测日志](rubric/evidence/verification.txt) · [来源与使用许可](SOURCES.md) · [任务清单](manifest.json)
