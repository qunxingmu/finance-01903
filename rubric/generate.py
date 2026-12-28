"""Rebuild the synthetic inputs. Python 3.12, standard library only."""
from argparse import ArgumentParser
from csv import writer
from pathlib import Path
from random import Random

SEED = 190302603
NAMES = {1: "栖港店", 2: "青禾店", 3: "云桥店", 4: "星堤店"}


def generate(out):
    out.mkdir(parents=True, exist_ok=True)
    rng = Random(SEED)
    orders, refunds, cash = [], [], []

    def date(m, d):
        return f"2026-{m:02}-{d:02}"

    def order(s, key, m, d, fen):
        oid = f"O-{s}{key:03}"
        orders.append([oid, f"S0{s}", NAMES[s], date(m, d), fen])
        return oid

    def pay(s, oid, m, d, fen, refund=""):
        cash.append([f"F-{len(cash)+1:04}", oid, f"S0{s}", date(m,d),
                     "out" if refund else "in", refund, fen])

    def refund(s, oid, key, m, d, fen, repeat=False):
        rid = f"R-{s}{key:03}"
        for _ in range(2 if repeat else 1):
            refunds.append([f"N-{len(refunds)+1:04}", rid, oid, f"S0{s}", date(m,d), fen])
        return rid

    a = order(1,1,2,8,12000)
    b = order(1,2,2,19,10000)
    pay(1,b,2,20,10000)
    c = order(1,3,3,9,30000)
    r = refund(1,b,1,3,3,2000,True)
    refund(1,"O-1999",2,3,6,1250)
    pay(1,a,3,1,12000)
    pay(1,b,3,5,2000,r)
    pay(1,c,3,12,8000)
    pay(1,c,3,31,6000)
    for s in (2,3):
        for m in (1,2,3):
            for i in range(1,9):
                d = (i-1)*3 + rng.randint(1,3)
                amount = rng.randint(183400, 745600)
                key = m*100+i
                oid = order(s, key, m, d, amount)
                # Different stores have different collection cycles.
                ratio = (35 if m==3 else 65) if s==2 else (80 if m==3 else 45)
                first = amount*ratio//100
                pay(s,oid,m,d+1,first)
                if i in (2,5,8):
                    pay(s,oid,m,d+3,amount-first)
                elif m<3:
                    pay(s,oid,m+1,i+1,amount-first)
                if i in (2,8):
                    reduced = amount//4
                    rid = refund(s,oid,key,m,d+4,reduced,i==2)
                    pay(s,oid,m,d+4,reduced,rid)
                if m<3 and i in (3,5):
                    reduced = amount//3
                    rid = refund(s,oid,key,m+1,i+2,reduced,i==5 and s==2)
                    pay(s,oid,m+1,i+4,reduced,rid)
    refund(2,"O-2981",981,3,18,50005)
    refund(3,"O-3952",952,2,17,8670)
    a = order(4,1,1,30,380000)
    pay(4,a,1,31,380000)
    r = refund(4,a,1,2,28,30000)
    pay(4,a,3,1,30000,r)
    b = order(4,2,3,20,540000)
    pay(4,b,3,21,340000)
    for name, fields, rows in [
        ("orders", "order_id,store_id,store_name,confirmed_on,amount_fen", orders),
        ("refunds", "notice_id,refund_id,order_id,store_id,confirmed_on,amount_fen", refunds),
        ("payments", "flow_id,order_id,store_id,paid_on,kind,refund_id,amount_fen", cash)
    ]:
        rng.shuffle(rows)
        with (out / (name+".csv")).open("w",encoding="utf-8",newline="") as f:
            w=writer(f,lineterminator="\n")
            w.writerow(fields.split(","))
            w.writerows(rows)
        print(name, len(rows))


if __name__=="__main__":
    args=ArgumentParser()
    args.add_argument("--out",type=Path,required=True)
    generate(args.parse_args().out)
