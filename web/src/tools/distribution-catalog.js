// What each name asks. The inverse functions do not share one direction:
// t, χ² and F take the probability above the answer, the discrete ones the
// probability up to and including it. InvNormCD names its tail.
const DENSITY = "density", BETWEEN = "interval", FROM_BELOW = "inverse", FROM_ABOVE = "inverseSurvival";

// Every accepted order of arguments, told apart by their number alone.
// An omitted Lower is 0, an omitted μ is 0, σ is 1 and the tail is left.
const discreteBounds = (...parameters) => [["Upper", ...parameters], ["Lower", "Upper", ...parameters]];
export const DISTRIBUTION_FUNCTIONS = {
  NormPD: { family: "normal", asks: DENSITY, forms: [["x"], ["x", "μ", "σ"]], use: "NormPD(x[,μ,σ])" },
  NormCD: { family: "normal", asks: BETWEEN, forms: [["Lower", "Upper"], ["Lower", "Upper", "μ", "σ"]], use: "NormCD(Lower,Upper[,μ,σ])" },
  InvNormCD: { family: "normal", asks: "tail", forms: [["p"], ["tail", "p"], ["p", "μ", "σ"], ["tail", "p", "μ", "σ"]], use: "InvNormCD([tail,]p[,μ,σ])" },
  tPD: { family: "studentT", asks: DENSITY, forms: [["x", "df"]], use: "tPD(x,df)" },
  tCD: { family: "studentT", asks: BETWEEN, forms: [["Lower", "Upper", "df"]], use: "tCD(Lower,Upper,df)" },
  InvTCD: { family: "studentT", asks: FROM_ABOVE, forms: [["p", "df"]], use: "InvTCD(p,df)" },
  ChiPD: { family: "chiSquare", asks: DENSITY, forms: [["x", "df"]], use: "ChiPD(x,df)" },
  ChiCD: { family: "chiSquare", asks: BETWEEN, forms: [["Lower", "Upper", "df"]], use: "ChiCD(Lower,Upper,df)" },
  InvChiCD: { family: "chiSquare", asks: FROM_ABOVE, forms: [["p", "df"]], use: "InvChiCD(p,df)" },
  FPD: { family: "f", asks: DENSITY, forms: [["x", "n:df", "d:df"]], use: "FPD(x,n:df,d:df)" },
  FCD: { family: "f", asks: BETWEEN, forms: [["Lower", "Upper", "n:df", "d:df"]], use: "FCD(Lower,Upper,n:df,d:df)" },
  InvFCD: { family: "f", asks: FROM_ABOVE, forms: [["p", "n:df", "d:df"]], use: "InvFCD(p,n:df,d:df)" },
  BinomialPD: { family: "binomial", asks: DENSITY, forms: [["x", "n", "P"]], use: "BinomialPD(x,n,P)" },
  BinomialCD: { family: "binomial", asks: BETWEEN, forms: discreteBounds("n", "P"), use: "BinomialCD([Lower,]Upper,n,P)" },
  InvBinomialCD: { family: "binomial", asks: FROM_BELOW, forms: [["p", "n", "P"]], use: "InvBinomialCD(p,n,P)" },
  PoissonPD: { family: "poisson", asks: DENSITY, forms: [["x", "λ"]], use: "PoissonPD(x,λ)" },
  PoissonCD: { family: "poisson", asks: BETWEEN, forms: discreteBounds("λ"), use: "PoissonCD([Lower,]Upper,λ)" },
  InvPoissonCD: { family: "poisson", asks: FROM_BELOW, forms: [["p", "λ"]], use: "InvPoissonCD(p,λ)" },
  GeoPD: { family: "geometric", asks: DENSITY, forms: [["x", "P"]], use: "GeoPD(x,P)" },
  GeoCD: { family: "geometric", asks: BETWEEN, forms: discreteBounds("P"), use: "GeoCD([Lower,]Upper,P)" },
  InvGeoCD: { family: "geometric", asks: FROM_BELOW, forms: [["p", "P"]], use: "InvGeoCD(p,P)" },
  HypergeoPD: { family: "hypergeometric", asks: DENSITY, forms: [["x", "n", "M", "N"]], use: "HypergeoPD(x,n,M,N)" },
  HypergeoCD: { family: "hypergeometric", asks: BETWEEN, forms: discreteBounds("n", "M", "N"), use: "HypergeoCD([Lower,]Upper,n,M,N)" },
  InvHypergeoCD: { family: "hypergeometric", asks: FROM_BELOW, forms: [["p", "n", "M", "N"]], use: "InvHypergeoCD(p,n,M,N)" },
};
// Catalog templates for worksheet entry and stored catalog validation.
export const DISTRIBUTION_TEMPLATES = Object.entries(DISTRIBUTION_FUNCTIONS).map(([name, { forms }]) =>
  name + "(" + forms[0].map(() => "□").join(",") + ")");
