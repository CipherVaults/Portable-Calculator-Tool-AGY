"""Exact integer and rational references for instrument graphs and experiments."""
from fractions import Fraction
from math import comb
from collections import Counter

def bundle_cases(add):
    for family, params, law in [
        ("geometric", {"p": .25}, lambda k: Fraction(1,4)*Fraction(3,4)**(k-1) if k>=1 else 0),
        ("hypergeometric", {"population":52,"successes":4,"draws":5},
            lambda k: Fraction(comb(4,k)*comb(48,5-k),comb(52,5)) if 0<=k<=4 else 0),
    ]:
        for q, args, expected in [
            ("density",{"x":2},law(2)),("cdf",{"x":2},sum(law(i) for i in range(3))),
            ("survival",{"x":2},1-sum(law(i) for i in range(3))),
            ("interval",{"lo":1,"hi":3},sum(law(i) for i in range(1,4))),
            ("inverse",{"p":.5},next(n for n in range(12) if sum(law(i) for i in range(n+1))>=Fraction(1,2))),
        ]:
            add("bundle-"+family+"-"+q, f"{family} {q} {args}","calc.stats",
                dict(action="distribution",family=dict(kind=family,**params),query=dict(kind=q,**args)),
                {"value":float(expected)},rel="2e-14")
        add("bundle-batch-"+family,"P(X=k), k=0,1,2","calc.stats",
            dict(action="distributionBatch",family=dict(kind=family,**params),
                 queries=[dict(kind="density",x=x) for x in range(3)]),
            {"probabilities":[{"value":float(law(i))} for i in range(3)]},rel="2e-14")
    for kind,opts,weights,base in [
        ("coin",{"weights":[1,3]},[1,3],0),("dice",{"sides":20},[1]*20,1),
        ("spinner",{"sides":4,"weights":[0,4,0,1]},[0,4,0,1],1),
        ("marble",{"sides":3,"weights":[3,3,2],"replacement":False},[3,3,2],1),
        ("card",{"sides":32,"replacement":False},[1]*32,1),
        ("integer",{"min":-2,"max":2,"draws":3,"replacement":False},[1]*5,-2),
    ]:
        state=17071
        pool=weights[:]
        outcomes=[]
        for _ in range(8):
            trial=[]
            for _ in range(opts.get("draws",1)):
                total=sum(pool)
                while True:
                    state=(1664525*state+1013904223)%(2**32)
                    high,low=divmod(state*total,2**32)
                    if low>=2**32%total: break
                faces=[i for i,freq in enumerate(pool) for _ in range(freq)]
                idx=faces[high]; trial.append(base+idx)
                if not opts.get("replacement",True):
                    pool[idx]=0 if kind=="integer" else pool[idx]-1
            outcomes.extend(trial if kind=="integer" else [sum(trial)])
            if kind=="integer":pool=weights[:]
        add("bundle-sim-"+kind,kind+" seeded trials, seed 17071","calc.probSim",
            dict(kind=kind,seed=17071,trials=8,**opts),{"outcomes":outcomes,"frequencies":dict(Counter(map(str,outcomes)))})
    w=dict(xMin=-2,xMax=2,yMin=-2,yMax=2)
    def graph(key,expr,checks,**args):
        add("bundle-graph-"+key,", ".join(expr),"graph.explore",dict(
            functions=[dict(id=f"f{i+1}",expression=s) for i,s in enumerate(expr)],
            window=w,xs=[-1,0,1],trace=1,**args),checks)
    graph("composite",["x+1","x^2","y1(y2)"],{"table.rows.0.values":[0,1,2],"table.rows.1.values":[1,0,1],"table.rows.2.values":[2,1,2]})
    graph("domain",["x^2, [0,2]","x=y^2"],{"table.rows.0.values":[None,1],"table.rows.1.values":[0,0],"table.rows.2.values":[1,1],"curves.1.horizontal":True})
    graph("parameter",["Ax^2 - 1, [A=1,2,3]"],{"table.rows.0.values":[0,1,2],"table.rows.1.values":[-1,-1,-1],"table.rows.2.values":[0,1,2]})
    for mode in ("intersection","union"):
        # Half-plane x>=0 and y>0, sampled at cell centers.
        runs=[]
        for y in range(128):
            if mode=="intersection" and y<64:runs.append([y,96,192,3])
            if mode=="union":
                if y<64:runs.extend([[y,0,96,1],[y,96,192,3]])
                else:runs.append([y,96,192,2])
        graph(mode,["y>0","x>=0"],{"regionRuns":runs,"curves.0.dashed":True,"curves.1.dashed":False},region=mode)
    cells=[dict(address=addr,source=s) for addr,s in [
        ("A1","3"),("B1","4"),("C1","=CellProd(A1:B1)"),("D1","=CellIf(A1<B1,Grab(C1),1/0)")]]
    add("bundle-sheet","CellProd, CellIf and Grab","calc.sheet.recalculate",dict(version=1,revision=0,cells=cells),
        {f"cells.{i}.value":v for i,v in enumerate([3,4,12,12])})
    rules=[dict(id="a",order=1,rhs="a(n)/2",seeds=["8"]),dict(id="b",order=1,rhs="b(n)+1",seeds=["0"])]
    add("bundle-recursion","a(n)=8·2⁻ⁿ; b(n)=n","calc.recurrence.table",
        dict(rules=rules,initialIndex=0,start=0,count=5,step=1),{f"rows.{i}.values":{"a":8/2**i,"b":i} for i in range(5)})
