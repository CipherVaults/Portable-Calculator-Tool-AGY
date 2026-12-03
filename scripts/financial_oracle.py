"""Financial reference cases using independent 80-digit decimal cash-flow schedules."""

from datetime import date
from decimal import Decimal as D, localcontext


def add_financial(add):
    def case(name, description, mode, req, expected):
        checks = {key if "." in key else "values." + key: str(value) for key, value in expected.items()}
        add("financial-" + name, description, "financial.calculate", dict(mode=mode, **req), checks,
            rel="3e-30", absolute="2e-30")

    with localcontext() as context:
        context.prec = 80
        for basis in (360, 365):
            interest = D(3000) * D("0.05") * 730 / basis
            case("si-" + str(basis), "3000 at 5% for 730 days", "simple",
                 dict(pv="-3000", rate="5", days=730, basis=basis), dict(si=interest, sfv=3000 + interest))
        for begin, payments, compounds in [(False, 12, 12), (True, 12, 2)]:
            # Discount each dated payment independently.
            growth = (1 + D("0.06") / compounds) ** (D(compounds) / payments)
            annuity = sum(growth ** -k for k in range(0 if begin else 1, 24 if begin else 25))
            installment = -(D(1200) + D(100) / growth ** 24) / annuity
            case_id = "due" if begin else "ordinary"
            data = dict(n="24", rate="6", pv="1200", pmt=str(+installment)[:36], fv="100",
                        payments=payments, compounds=compounds, begin=begin)
            for solve in ("n", "rate", "pv", "pmt", "fv"):
                req = {k: v for k, v in data.items() if k != solve}
                case("tvm-" + case_id + "-" + solve, "Discounted 24-payment annuity, solve " + solve,
                     "tvm", dict(solve=solve, **req), {solve: data[solve] if solve != "pmt" else installment})
        case("tvm-zero", "Zero-rate installment", "tvm",
             dict(solve="pmt", n="25",rate="0",pv="1000",fv="0",payments=1,compounds=1,begin=True), dict(pmt=-40))
        flows = [-1000, 400, 500, 600]
        discounted = [D(v) / D("1.10") ** i for i,v in enumerate(flows)]
        npv = sum(discounted)
        for solve, answer in [("npv",npv),("nfv", npv * D("1.1")**3),("pbp",2 - sum(discounted[:3]) / discounted[3])]:
            case("cash-" + solve, "Discount −1000, 400, 500, 600 at 10%", "cash",
                 dict(solve=solve, rate="10",flows=list(map(str,flows))),{solve:answer})
        case("cash-irr","−100 + 121/(1+i)² = 0","cash",dict(solve="irr",flows=["-100","0","121"]),dict(irr=10))
        # Construct cash flows from two known growth roots. The implemented
        # three-flow convention selects the admissible rate nearest zero.
        for tag, g, h in [("close","1.10","1.11"),("repeated","1.10","1.10"),("signed","0.98","1.04")]:
            g, h = D(g), D(h)
            cash = [-100,100*(g+h),-100*g*h]
            answer = min((g-1,h-1), key=lambda i:(abs(i),i))*100
            case("cash-irr-"+tag, "Cash flows with known growth roots "+str(g)+" and "+str(h),
                 "cash",dict(solve="irr",flows=list(map(str,cash))),dict(irr=answer))
        for begin,pv,pmt,fv in [(True,"-1000","1000","0"),(False,"0","1000","-1000")]:
            add("financial-tvm-indeterminate-"+str(int(begin)), "Rate-independent one-payment annuity",
                "financial.calculate",dict(mode="tvm",solve="rate",n="1",pv=pv,pmt=pmt,fv=fv,payments=12,compounds=2,begin=begin),
                {"$error":"domain_error"})
        for begin in [False, True]:
            bal = D(1000)
            principal, interest = [], []
            for j in range(4):
                paid_interest = D(0) if begin and j == 0 else -bal * D("0.01")
                principal.append(D(-90) - paid_interest)
                interest.append(paid_interest)
                bal += principal[-1]
            case("amort-" + ("due" if begin else "end"), "Balance after four periods; portions for periods 2–4",
                 "amortization", dict(pv="1000",pmt="-90",rate="12",payments=12,compounds=12,begin=begin,pm1=2,pm2=4),
                 dict(bal=bal,int=interest[1],prn=principal[1],sumInt=sum(interest[1:]),sumPrn=sum(principal[1:])))
        for solve,answer in [("eff",((1 + D("0.05")/6)**6 - 1)*100),("apr", (D("1.05")**(D(1)/6)-1)*600)]:
            case("rate-"+solve,"5% converted with six compounding periods", "conversion",
                 dict(solve=solve, rate="5",compounds=6),{solve:answer})
        for key,answer in [("cost",80),("sell",100),("margin",20)]:
            pair = dict(cost="80",sell="100",margin="20")
            del pair[key]
            case("margin-"+key,"80 cost, 100 selling price, 20% margin","margin",dict(solve=key,**pair),{key:answer})
        for basis, days in [(360,30),(365,31)]:
            case("days-"+str(basis),"Leap February month end to March month end","days",
                 dict(solve="between",start="2024-02-29",end="2024-03-31",basis=basis),dict(days=days))
        case("days-after","Leap February calendar offset","days",dict(solve="after",start="2024-02-28",days=2,basis=365),dict(date="2024-03-01"))
        case("days-before","Previous month-end","days",dict(solve="before",start="2024-03-01",days=1,basis=365),dict(date="2024-02-29"))
        for method, charges in [("sl",[2400]*5),("syd",[4000,3200,2400,1600,800]),
                                ("fp",[D(12000)*D(".2")*D(".8")**i for i in range(5)]),
                                ("db",[D(12000)*D(".4")*D(".6")**i for i in range(5)])]:
            remaining = D(12000)
            checks = dict(first=charges[0])
            for i, amount in enumerate(charges):
                remaining -= amount
                checks[f"schedule.{i}.charge"] = amount
                checks[f"schedule.{i}.remaining"] = remaining
            req = dict(solve=method, life=5, cost="12000", salvage="0", months=12)
            if method in ("fp","db"):
                req["rate"] = "20" if method == "fp" else "200"
            case("depreciation-"+method,"Five-year schedule for a 12000 asset","depreciation",req,checks)
        settle, previous, upcoming = date(2024,6,1),date(2023,12,15),date(2024,6,15)
        a, b, period = (settle-previous).days,(upcoming-settle).days,(upcoming-previous).days
        fraction = D(b) / period
        dirty = -sum((D("1.5") if k < 9 else D("101.5")) / D("1.02")**(k+fraction) for k in range(10))
        accrued = -D("1.5")*a/period
        clean = dirty-accrued
        base = dict(start=settle.isoformat(),end="2028-12-15",redemption="100",coupon="3",basis=365,frequency=2)
        for target in ("price","yield"):
            req = dict(solve=target, **base, **({"rate":"4"} if target == "price" else {"price":str(clean)[:36]}))
            case("bond-"+target,"Semiannual bond with ten dated coupon cash flows", "bond",req,
                 {"yield":4,"int":accrued,"price":clean,"cst":dirty,"a":a,"b":b,"d":period,"coupons.0":"2024-06-15","coupons.9":"2028-12-15"})
        # The final coupon uses simple interest for the fraction to redemption.
        case("bond-final", "One remaining semiannual coupon, 30/360 basis", "bond",
             dict(solve="price",start="2024-03-15",end="2024-06-15",redemption="100",coupon="4",rate="6",basis=360,frequency=2),
             dict(cst=-D(102)/D("1.015"), int=-1, d=180, b=90, a=90))
