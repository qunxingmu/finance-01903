"""Independent CSV reconciliation. No JavaScript, HTML or precomputed totals are read."""
import argparse
import csv
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

MONTHS = ["2026-01", "2026-02", "2026-03"]
STORES = ["S01", "S02", "S03", "S04"]
FIELDS = ("opening_fen sales_fen refunds_fen net_sales_fen received_fen paid_fen "
          "net_cash_fen change_fen closing_fen duplicates orphans late_in cross_refunds").split()
HEADER = ["month","scope","store_id"] + FIELDS
DETAIL = "month scope segment source_id store_id order_id refund_id date type amount_fen contribution_fen".split()
SEGMENTS = "opening sales refunds received paid closing net_sales net_cash change duplicates orphans late_in cross_refunds".split()


def read(path, header=None):
    with path.open(encoding="utf-8-sig",newline="") as f:
        rows = csv.DictReader(f)
        if header and rows.fieldnames != header:
            raise ValueError(f"{path.name} 表头不符，需要 {','.join(header)}")
        records = list(rows)
        if any(None in r or None in r.values() for r in records):
            raise ValueError(f"{path.name} 列数错误")
        return records


def money(row):
    x = row["amount_fen"]
    if not x.isdigit() or int(x)<=0:
        raise ValueError("金额必须为正整数分")
    return Decimal(x)


def events(folder):
    """Reconstruct a journal from three tables before any date filters."""
    orders, notes, valid, flow_keys = {}, {}, set(), set()
    entries = []

    def add(r, kind, key, direction, flags=()):
        day = r.get("paid_on", r.get("confirmed_on"))
        if date.fromisoformat(day).isoformat()!=day or day[:7] not in MONTHS or r["store_id"] not in STORES:
            raise ValueError(f"门店或日期错误 {key}")
        entries.append(dict(source_id=key, store_id=r["store_id"], order_id=r["order_id"],
                            refund_id=r.get("refund_id",""),date=day, type=kind,
                            amount_fen=money(r), impact=direction*money(r),flags=set(flags)))

    for r in read(folder/"orders.csv"):
        key=r["order_id"]
        if key in orders:
            raise ValueError(f"订单编号重复 {key}")
        orders[key]=r
        add(r,"sale",key,1)
    for r in sorted(read(folder/"refunds.csv"),key=lambda x:x["notice_id"]):
        rid=r['refund_id']
        signature=(r['order_id'],r['store_id'],r['confirmed_on'],money(r))
        if rid in notes:
            if notes[rid]!=signature:
                raise ValueError(f"退款编号冲突 {rid}")
            add(r,"refund",r["notice_id"],0,["duplicates"])
            continue
        notes[rid]=signature
        original=orders.get(r["order_id"])
        if not original:
            add(r,"refund",r["notice_id"],0,["orphans"])
            continue
        if original["store_id"]!=r["store_id"] or original["confirmed_on"]>r["confirmed_on"]:
            raise ValueError(f"退款与原单冲突 {rid}")
        valid.add(rid)
        cross = original["confirmed_on"][:7] < r["confirmed_on"][:7]
        add(r,"refund",r["notice_id"],-1,["cross_refunds"] if cross else [])
    for r in read(folder/"payments.csv"):
        key=r["flow_id"]
        if key in flow_keys or r["kind"] not in ("in","out"):
            raise ValueError(f"流水无效 {key}")
        flow_keys.add(key)
        original=orders.get(r["order_id"])
        if not original:
            add(r,r["kind"],key,0,["orphans"])
            continue
        if r["store_id"]!=original["store_id"] or r['paid_on']<original['confirmed_on']:
            raise ValueError(f"流水与原单冲突 {key}")
        if r["kind"]=="out":
            rid=r["refund_id"]
            if rid not in valid or notes[rid][0]!=r["order_id"] or r["paid_on"]<notes[rid][2]:
                raise ValueError(f"退款支付关联冲突 {key}")
            add(r,"out",key,1)
        else:
            if r["refund_id"]:
                raise ValueError(f"收款不应关联退款 {key}")
            late = original["confirmed_on"][:7]<r["paid_on"][:7]
            add(r,"in",key,-1,["late_in"] if late else [])
    return entries


def compute(entries,month,store):
    rows=[e for e in entries if store in ("ALL",e["store_id"])]
    before=sum(e["impact"] for e in rows if e["date"][:7]<month)
    through=sum(e["impact"] for e in rows if e["date"][:7]<=month)
    current=[e for e in rows if e["date"][:7]==month]
    sales, refunds, incoming, outgoing = [
        sum(e['amount_fen'] for e in current if e["type"]==kind and e["impact"])
        for kind in ("sale","refund","in","out")]
    net, cash = sales-refunds, incoming-outgoing
    if before+net-cash!=through:
        raise ValueError(f"余额未勾稽 {store} {month}")
    nums=[before,sales,refunds,net,incoming,outgoing,cash,net-cash,through]
    nums.extend(sum(flag in e["flags"] for e in current) for flag in FIELDS[-4:])
    return {k:str(int(v)) for k,v in zip(FIELDS,nums)}


def summaries(entries,m,s):
    keys=STORES+["ALL"] if s=="ALL" else [s]
    return [dict(month=m,scope=s,store_id=k,**compute(entries,m,k)) for k in keys]


def details(entries,m,s,segment):
    accepted={'sales':['sale'],'refunds':['refund'],'received':['in'],'paid':['out'],
              'net_sales':['sale','refund'],'net_cash':['in','out']}
    for e in entries:
        if s not in ('ALL',e['store_id']):
            continue
        period=e["date"][:7]
        contribution=e["impact"]
        if segment in FIELDS[-4:]:
            if period!=m or segment not in e["flags"]:
                continue
        else:
            if not contribution:
                continue
            if segment=='opening' and period>=m:
                continue
            if segment=='closing' and period>m:
                continue
            if segment not in ('opening','closing') and period!=m:
                continue
            if segment in accepted and e['type'] not in accepted[segment]:
                continue
            if segment=='net_cash':
                contribution=-contribution
        row=dict(month=m,scope=s,segment=segment,contribution_fen=str(int(contribution)))
        row.update({k:str(e[k]) for k in DETAIL[3:-1]})
        yield row


def compare(rows, expected, key, context):
    actual, target, errors = {}, {}, []
    for row in rows:
        if row[key] in actual:
            errors.append(f"{context} {row[key]} 重复行")
        actual[row[key]]=row
    for row in expected:
        target[row[key]]=row
    for ident in sorted(set(target)|set(actual)):
        if ident not in target or ident not in actual:
            errors.append(f"{context} {ident} "+("缺行" if ident in target else "多余行"))
            continue
        for field,value in target[ident].items():
            found=actual[ident][field]
            if found!=value:
                errors.append(f"{context} {ident} {field} expected={value} actual={found}")
    if errors:
        raise ValueError("\n".join(errors))


def require(condition,text):
    if not condition:
        raise ValueError(text)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--inputs',type=Path,required=True)
    parser.add_argument('--actual',type=Path)
    parser.add_argument('--details',type=Path)
    parser.add_argument('--month',choices=MONTHS)
    parser.add_argument('--scope',choices=STORES+['ALL'])
    parser.add_argument('--segment',choices=SEGMENTS)
    parser.add_argument('--write-expected',type=Path)
    args=parser.parse_args()
    journal=events(args.inputs)
    expected=[]
    for m in MONTHS:
        rows=summaries(journal,m,'ALL')
        for key in FIELDS:
            require(sum(int(r[key]) for r in rows[:-1])==int(rows[-1][key]),f'{m} {key} 跨店不合')
        for s in STORES+['ALL']:
            stats=compute(journal,m,s)
            for segment in SEGMENTS:
                parts=list(details(journal,m,s,segment))
                val = (len(parts) if segment in FIELDS[-4:] else
                       sum(int(e["contribution_fen"]) for e in parts)*
                       (-1 if segment in ('refunds','received') else 1))
                require(str(val)==stats.get(segment+"_fen",stats.get(segment)), f"{m} {s} {segment} 明细不合")
        expected.extend(rows)
    if args.write_expected:
        with args.write_expected.open("w",encoding="utf-8",newline="") as f:
            w=csv.DictWriter(f,fieldnames=HEADER,lineterminator="\n")
            w.writeheader()
            w.writerows(expected)
    print(f'PASS independent ledger | inputs={len(journal)} rows | 15 balances | 195 detail checks')
    for file,header in [(args.actual,HEADER),(args.details,DETAIL)]:
        if not file:
            continue
        actual=read(file,header)
        first=actual[0] if actual else {}
        m,s=args.month or first.get('month'),args.scope or first.get('scope')
        require(m in MONTHS and s in STORES+['ALL'],'请指定有效 --month 和 --scope')
        if header==HEADER:
            compare(actual,summaries(journal,m,s),'store_id',f"{m} {s}")
            print(f'PASS report | {m} {s} | rows={len(actual)} | differences=0')
        else:
            seg=args.segment or first.get('segment')
            require(seg in SEGMENTS,'请指定有效 --segment')
            compare(actual,details(journal,m,s,seg),'source_id',f"{m} {s} {seg}")
            print(f'PASS details | {m} {s} {seg} | rows={len(actual)} | differences=0')


if __name__=="__main__":
    try:
        main()
    except (ValueError,KeyError,ArithmeticError,OSError,csv.Error) as exc:
        print(f'FAIL {exc}',file=sys.stderr)
        sys.exit(1)
