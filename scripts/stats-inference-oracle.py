"""Independent SciPy, NumPy design-matrix, and NIST StRD inference references.

SiRstv observations and certified SS/MS/F: https://www.itl.nist.gov/div898/strd/anova/SiRstv.dat
All inputs and references are local during QA.
"""
import math

import numpy as np
from scipy import stats


def register(add, cases=None):
    def case(name, req, checks, *, absolute="2e-11", rel="3e-10"):
        add("stats-" + name, name.replace("-", " "), "stats.inference", req, checks,
            absolute=absolute, rel=rel)

    def test(name, req, statistic, law, **more):
        tail = req.get("alternative", "twoSided")
        p = (law.sf(statistic) if tail == "greater" else law.cdf(statistic) if tail == "less"
             else min(1, 2 * min(law.sf(statistic), law.cdf(statistic))))
        case(name, req, dict(statistic=float(statistic), p=float(p), **more),
             absolute="0" if abs(p) < 1e-20 else "2e-11")

    def interval(name, req, estimate, se, law, **more):
        critical = law.isf((1 - req.get("level", 0.95)) / 2)
        case(name, dict(req, interval=True), dict(estimate=estimate, se=se, critical=critical,
             lower=estimate-critical*se, upper=estimate+critical*se, **more))

    z = stats.norm
    # Distinct directional conditions, decimal confidence levels, and a tiny upper tail.
    req = dict(kind="z1", sample=dict(n=36, mean=104), sigma=12, null=100, alternative="greater")
    test("z1-summary", req, 2, z, estimate=104, se=2)
    test("z1-small-tail", dict(req, sample=dict(n=36, mean=126)), 13, z)
    interval("z1-summary-interval", dict(req, level=.99), 104, 2, z)
    xs, ys = [2, 3, 3, 5, 7, 10], [1, 3, 4, 4, 4]
    mean1, mean2 = np.mean(xs), np.mean(ys)
    weighted = dict(values=[2, 3, 5, 7, 10], freq=[1, 2, 1, 1, 1])
    req = dict(kind="z1", sample=weighted, sigma=2.5, null=6, alternative="less")
    test("z1-frequency", req, (mean1-6)*math.sqrt(len(xs))/2.5, z)
    interval("z1-list-interval", req, mean1, 2.5/math.sqrt(len(xs)), z)
    variances = [np.var(xs, ddof=1), np.var(ys, ddof=1)]
    raw = dict(sample=dict(values=xs), sample2=dict(values=ys))
    summary = dict(sample=dict(n=len(xs), mean=mean1, sd=math.sqrt(variances[0])),
                   sample2=dict(n=len(ys), mean=mean2, sd=math.sqrt(variances[1])))
    req = dict(raw, kind="z2", sigma=3, sigma2=2)
    delta = mean1-mean2
    se = math.sqrt(9/len(xs) + 4/len(ys))
    test("z2-list", req, delta/se, z)
    interval("z2-list-interval", req, delta, se, z)
    interval("z2-summary-interval", dict(req, **summary), delta, se, z)

    req = dict(kind="propZ1", sample=dict(n=40, successes=26), null=.6, alternative="greater")
    test("prop-z1-count", req, (.65-.6)/math.sqrt(.6*.4/40), z, estimate=.65)
    interval("prop-z1-count-interval", req, .65, math.sqrt(.65*.35/40), z)
    interval("prop-z1-list-interval", dict(req, sample=dict(values=[0,1],freq=[14,26])),
             .65, math.sqrt(.65*.35/40), z)
    req = dict(kind="propZ2", sample=dict(n=40, successes=26), sample2=dict(n=30, successes=15))
    pooled = 41/70
    test("prop-z2-count", req, .15/math.sqrt(pooled*(1-pooled)*(1/40 + 1/30)), z)
    se = math.sqrt(.65*.35/40 + .5*.5/30)
    interval("prop-z2-count-interval", req, .15, se, z)
    interval("prop-z2-list-interval", dict(req, sample=dict(values=[0,1],freq=[14,26]),
             sample2=dict(values=[0,1],freq=[15,15])), .15, se, z)

    req = dict(kind="t1", sample=weighted, null=4)
    t1 = stats.ttest_1samp(xs, 4)
    test("t1-frequency", req, t1.statistic, stats.t(t1.df), df=float(t1.df))
    se = stats.sem(xs)
    interval("t1-list-interval", req, mean1, se, stats.t(t1.df), df=float(t1.df))
    interval("t1-summary-interval", dict(req, sample=summary["sample"]), mean1, se, stats.t(t1.df))
    for pooled in [False, True]:
        label = "pooled" if pooled else "welch"
        req = dict(raw, kind="t2", pooled=pooled, alternative="less")
        tt = stats.ttest_ind(xs, ys, equal_var=pooled)
        law = stats.t(tt.df)
        test("t2-"+label+"-list", req, tt.statistic, law, df=tt.df)
        se = delta / tt.statistic
        interval("t2-"+label+"-list-interval", req, delta, se, law, df=tt.df)
        interval("t2-"+label+"-summary-interval", dict(req, **summary), delta, se, law)

    req = dict(kind="regT", x=[1,2,3,4,5], y=[2,2,5,7,6], freq=[1,2,1,1,1])
    lx = np.repeat(req["x"], req["freq"])
    ly = np.repeat(req["y"], req["freq"])
    reg = stats.linregress(lx, ly)
    test("regression-t", req, reg.slope/reg.stderr, stats.t(len(lx)-2), se=reg.stderr,
         regression=dict(a=reg.intercept, b=reg.slope, r=reg.rvalue, r2=reg.rvalue**2))

    observed, expected = [16, 14, 11, 9], [12.5]*4
    goodness = stats.chisquare(observed, expected, ddof=1)
    case("chi-gof", dict(kind="chiGof", observed=observed, expected=expected, df=2),
         dict(statistic=goodness.statistic, p=goodness.pvalue, df=2,
              contributions=[(o-e)**2/e for o,e in zip(observed,expected)]))
    table = [[40, 20, 10], [30, 30, 20]]
    chi = stats.chi2_contingency(table, correction=False)
    case("chi-independence", dict(kind="chiInd", table=table),
         dict(statistic=chi.statistic, p=chi.pvalue, df=int(chi.dof), expected=chi.expected_freq.tolist()))
    ratio = variances[0] / variances[1]
    f = stats.f(len(xs)-1, len(ys)-1)
    test("f2-variance", dict(raw, kind="f2"), ratio, f, df=len(xs)-1, df2=len(ys)-1,
         **{"plot.left": f.ppf(f.sf(ratio)), "plot.right": ratio})
    test("f2-less", dict(kind="f2", sample=summary["sample2"], sample2=summary["sample"],
                         alternative="less"), 1/ratio, stats.f(len(ys)-1, len(xs)-1))

    # These decimal observations and the reference values below are NIST StRD SiRstv.
    data = [196.3052,196.1240,196.1890,196.2569,196.3403,
            196.3042,196.3825,196.1669,196.3257,196.0422,
            196.1303,196.2005,196.2889,196.0343,196.1811,
            196.2795,196.1748,196.1494,196.1485,195.9885,
            196.2119,196.1051,196.1850,196.0052,196.2090]
    f_nist = 1.18046237440255
    rows = [dict(source="factorA", df=4, ss=.0511462616, ms=.0127865654, f=f_nist,
                 p=stats.f.sf(f_nist, 4, 20)),
            dict(source="error", df=20, ss=.21663656, ms=.010831828),
            dict(source="total", df=24, ss=.2677828216)]
    case("anova1-nist-sirstv", dict(kind="anova1", factorA=[i//5+1 for i in range(25)], values=data),
         dict(statistic=f_nist, rows=rows, p=stats.f.sf(f_nist, 4, 20)))

    # Independent nested least-square projection for sequential SS, including unequal replication.
    for name, counts in [("replicated",[2]*6),("unreplicated",[1]*6),("unbalanced",[2,3,1,3,2,4])]:
        a,b,y=[],[],[]
        for i,n in enumerate(counts):
            row,col = divmod(i,3)
            for k in range(n):
                a.append(row); b.append(col); y.append([7,10,11,13,20,27][i]+[-1,1,2,-2][k])
        y, a, b = np.array(y), np.array(a), np.array(b)
        terms = [np.ones(len(y)), a, (b==1), (b==2), a*(b==1), a*(b==2)]
        rss = []
        for count in [1,2,4,6]:
            model = np.stack(terms[:count],axis=1)
            residual = y - model @ np.linalg.lstsq(model,y,rcond=None)[0]
            rss.append(residual @ residual)
        has_interaction = len(y)>6
        error_df = len(y)-(6 if has_interaction else 4)
        error_ss = rss[3 if has_interaction else 2]
        rows=[]
        for j,(factor,df) in enumerate([("factorA",1),("factorB",2)]+([("interaction",2)] if has_interaction else [])):
            ss = rss[j]-rss[j+1]
            stat = (ss/df)/(error_ss/error_df)
            rows.append(dict(source=factor, df=df, ss=ss, ms=ss/df, f=stat,
                             p=stats.f.sf(stat,df,error_df)))
        rows.extend([dict(source="error",df=error_df,ss=error_ss,ms=error_ss/error_df),
                     dict(source="total",df=len(y)-1,ss=rss[0])])
        case("anova2-"+name,dict(kind="anova2",factorA=a.tolist(),factorB=b.tolist(),values=y.tolist()),
             dict(rows=rows,p=rows[0]["p"],statistic=rows[0]["f"],
                  interaction=dict(levelsA=[0,1],levelsB=[0,1,2],
                      means=[[y[(a==i)&(b==j)].mean() for i in range(2)] for j in range(3)])))
