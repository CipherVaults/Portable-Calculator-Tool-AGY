"""Offline statistics reference cases using mpmath, textbook identities and NIST StRD.

Norris observations and certified statistics come from
https://www.itl.nist.gov/div898/strd/lls/data/LINKS/DATA/Norris.dat
"""
from statistics import median

import mpmath as mp


def pearson(x, y):
    xx = [v-mp.fsum(x)/len(x) for v in x]
    yy = [v-mp.fsum(y)/len(y) for v in y]
    return mp.fdot(xx,yy)/mp.sqrt(mp.fdot(xx,xx)*mp.fdot(yy,yy))


def add_models(add):
    def case(name, op, req, checks, tol="4e-10"):
        add("stats-" + name, name.replace("-", " "), "stats." + op, req, checks,
            absolute=tol, rel=tol)

    def model(name, x, y, coefficients, predict, corr=None, degree=None, mse=True, **extra):
        at = 3.25
        predictions = [predict(v) for v in x]
        residuals = [obs - est for obs, est in zip(y, predictions)]
        sse = mp.fdot(residuals, residuals)
        checks = dict(coefficients=coefficients, predictions=predictions, residuals=residuals,
                      forecast=predict(at), r=corr, **extra)
        checks["mse"] = sse / (len(x) - len(coefficients)) if mse else None
        checks["rSquared"] = 1 - sse/mp.fsum((z-mp.fsum(y)/len(y))**2 for z in y) if degree else (
            corr*corr if corr is not None else None)
        case(name, "regression", dict(model=name, x=x, y=y, forecastAt=at), checks,
             "3e-8" if name in ("logistic", "sinusoidal") else "4e-10")

    x = [0.5*i for i in range(1,15)]
    y = [3.3, 2.9, 4.1, 4.8, 4.3, 5.6, 5.0, 5.4, 7.2, 6.8, 7.7, 8.2, 7.9, 9.1]

    def poly(xdata, ydata, degree):
        # 80-digit normal equations supply independent coefficients in raw x.
        a = mp.matrix([[mp.mpf(z)**k for k in range(degree+1)] for z in xdata])
        return list(mp.lu_solve(a.T*a, a.T*mp.matrix(ydata)))

    for name, degree in [("linearAxB",1),("linearABx",1),("quadratic",2),("cubic",3),("quartic",4)]:
        c = poly(x,y,degree)
        model(name,x,y,c if name=="linearABx" else c[::-1],lambda t:mp.polyval(c[::-1],t),
              pearson(x,y) if degree==1 else None, degree=degree>1)

    # Independent median-median construction, including the unequal group sizes.
    side = (len(x)+1)//3
    groups = [(x[:side],y[:side]),(x[side:-side],y[side:-side]),(x[-side:],y[-side:])]
    points = [(median(a),median(b)) for a,b in groups]
    slope = (points[2][1]-points[0][1])/(points[2][0]-points[0][0])
    intercept = mp.fsum(b-slope*a for a,b in points)/3
    model("medMed",x,y,[slope,intercept],lambda t:slope*t+intercept,
          mse=False,summaryPoints=points)

    for name, logx, logy in [("logarithmic",True,False),("exponentialE",False,True),
                             ("exponentialBase",False,True),("power",True,True)]:
        xx = list(map(mp.log,x)) if logx else x
        yy = list(map(mp.log,y)) if logy else y
        a,b = poly(xx,yy,1)
        def predict(t):
            linear = a+b*(mp.log(t) if logx else t)
            return mp.exp(linear) if logy else linear
        model(name,x,y,[mp.exp(a) if logy else a,mp.exp(b) if name=="exponentialBase" else b],
              predict,pearson(xx,yy))

    # Solve the stationarity equations independently with arbitrary precision
    # derivatives; the actual observations include deterministic measurement noise.
    t = [i/4 for i in range(32)]
    for name, initial, curve in [
        ("sinusoidal",[2, 1.34, 0.3, 3],lambda z,a,b,c,d:a*mp.sin(b*z+c)+d),
        ("logistic",[6,0.9,12],lambda z,a,b,c:c/(1+a*mp.exp(-b*z)))]:
        obs = [float(curve(z,*initial))+((i*17)%5-2)*0.007 for i,z in enumerate(t)]
        def gradient(*p):
            residual = [curve(z,*p)-v for z,v in zip(t,obs)]
            return [mp.fsum(r*mp.diff(lambda q:curve(z,*p[:j],q,*p[j+1:]),p[j])
                            for z,r in zip(t,residual)) for j in range(len(p))]
        c = list(mp.findroot(gradient,initial,tol=mp.mpf("1e-36")))
        model(name,t,obs,c,lambda z:curve(z,*c))

    for name,a,b,c in [("early-growth",1000,1.1,50),("upper-shoulder",0.001,0.7,10)]:
        xx=[i/16 for i in range(17)]
        def growth(z):
            return c/(1+a*mp.exp(-b*z))
        yy=[float(growth(z)) for z in xx]
        case("logistic-"+name,"regression",dict(model="logistic",x=xx,y=yy,forecastAt=2),
             dict(coefficients=[a,b,c],forecast=growth(2),predictions=yy,residuals=[0]*len(yy),
                  r=None,rSquared=None,mse=0),"1e-8")

    # Each pair is (response, predictor) in the certified publication's order.
    norris = [(0.1,0.2),(338.8,337.4),(118.1,118.2),(888,884.6),(9.2,10.1),
              (228.1,226.5),(668.5,666.3),(998.5,996.3),(449.1,448.6),(778.9,777),
              (559.2,558.2),(0.3,0.4),(0.1,0.6),(778.1,775.5),(668.8,666.9),
              (339.3,338),(448.9,447.5),(10.8,11.6),(557.7,556),(228.3,228.1),
              (998,995.8),(888.8,887.6),(119.6,120.2),(0.3,0.3),(0.6,0.3),
              (557.6,556.8),(339.3,339.1),(888,887.2),(998.5,999),(778.9,779),
              (10.2,11.1),(117.6,118.3),(228.9,229.2),(668.4,669.1),(449.2,448.9),(0.2,0.5)]
    case("NIST-Norris","regression",dict(model="linearABx",x=[x for y,x in norris],y=[y for y,x in norris]),
         dict(coefficients=[-0.262323073774029,1.00211681802045],mse=0.782864662630069,
              rSquared=0.999993745883712),"2e-12")
    data = [2,3,4,4,5,6,7,8,21]
    case("box","chart",dict(kind="box",values=data,outliers=True),
         dict(boxPlot=[2,3.5,5,7.5,8],outliers=[21]))
    bins = [[1,4,2],[4,7,4],[7,10,2],[10,13,0],[13,16,0],[16,19,0],[19,22,1]]
    centre = mp.fsum(data)/len(data)
    sigma = mp.sqrt(mp.fsum((v-centre)**2 for v in data)/(len(data)-1))
    peak = 1/(mp.sqrt(2*mp.pi)*sigma)
    case("histogram","chart",dict(kind="histogram",values=data,start=1,width=3,overlay=True),
         {"bins":bins,"overlay.64":[centre,3*len(data)*peak]})
    case("brokenLine","chart",dict(kind="brokenLine",values=data,start=1,width=3),
         dict(points=[[(a+b)/2,n] for a,b,n in bins]))
    case("pie","chart",dict(kind="pie",values=[2,0,6]),dict(points=[[1,0.25],[2,0],[3,0.75]]))
    case("bar","chart",dict(kind="bar",values=[-1,2,0],series=[[3,0,-2]]),
         dict(series=[[[1,-1],[2,2],[3,0]],[[1,3],[2,0],[3,-2]]]))
    case("qq","chart",dict(kind="qq",values=data[::-1]),
         dict(points=[[mp.sqrt(2)*mp.erfinv(2*(mp.mpf(i)+mp.mpf(".625"))/(len(data)+mp.mpf(".25"))-1),v]
                      for i,v in enumerate(data)]))
    case("density","chart",dict(kind="density",values=data),
         {"points.0":[centre-4*sigma,peak*mp.exp(-8)],"points.64":[centre,peak],
          "points.128":[centre+4*sigma,peak*mp.exp(-8)]})
