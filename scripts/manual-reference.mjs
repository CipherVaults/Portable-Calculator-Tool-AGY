// Public reference editions and source identifiers from the review guide.
// These are bibliographic records, never a network dependency.
export const standards = [
  ["STD-01", "format", "IEEE 754-2019", [
    "IEEE Std 754-2019 · IEEE SA · 6210",
  ]],
  ["STD-02", "interval", "IEEE 1788-2015", [
    "IEEE Std 1788-2015 · IEEE SA · 4431",
  ]],
  ["STD-03", "si", "BIPM · SI 9 · v4.01 (2026-06)", [
    "BIPM · The International System of Units (SI) · DOI 10.59161/AUEZ1291",
  ]],
  ["STD-04", "constants", "NIST · CODATA 2022 · v9.0", [
    "NIST · The 2022 CODATA Recommended Values of the Fundamental Physical Constants · 2024-05-09",
  ]],
  ["STD-05", "gum", "JCGM 100:2008 + Amd 1:2026 · GUM-1:2023 · GUM-5:2026 · GUM-6:2020", [
    "JCGM 100 · DOI 10.59161/JCGM100-2008E",
    "Amd 1 · DOI 10.59161/PPDI3267",
    "GUM-1 · DOI 10.59161/JCGMGUM-1-2023",
    "GUM-5 · DOI 10.59161/YNLY8209",
    "GUM-6 · DOI 10.59161/JCGMGUM-6-2020",
  ]],
  ["STD-06", "multi", "JCGM 101:2008 · 102:2011", [
    "JCGM 101 · DOI 10.59161/JCGM101-2008",
    "JCGM 102 · DOI 10.59161/JCGM102-2011",
  ]],
  ["STD-07", "strd", "NIST · StRD", [
    "NIST Statistical Reference Datasets · NumAcc1, NumAcc4, Pontius, SiRstv",
  ]],
  ["STD-08", "dlmf", "NIST · DLMF", [
    "NIST Digital Library of Mathematical Functions · DLMF §4, §5, §8, §26",
  ]],
  ["STD-09", "model", "ISO/IEC 25010:2023", [
    "ISO/IEC 25010:2023 · SQuaRE · ISO 78176",
  ]],
  ["STD-10", "tests", "ISO/IEC/IEEE 29119-2:2021", [
    "ISO/IEC/IEEE 29119-2:2021 · ISO 79428",
  ]],
  ["STD-11", "vvuq", "ASME V&V 10-2019 (R2025)", [
    "ASME · Standard for Verification and Validation in Computational Solid Mechanics · V&V 10",
  ]],
  ["STD-12", "access", "WCAG 2.2 · AA", [
    "W3C · Web Content Accessibility Guidelines (WCAG) 2.2 · TR/WCAG22",
  ]],
];

export const checks = [
  ["SA3-01", "limits", "meta.versions", "Documentation/pbs/V3_CONFORMANCE_MATRIX.md"],
  ["SA3-02", "troubleshooting", "MATH_ACCURACY_REPORT.json", "scripts/math-stress-ui.mjs"],
  ["SA3-03", "methods", "SA-EX-01…05, SA-EX-10…12", "scripts/math-stress-oracle.py"],
  ["SA3-04", "statistics-lab", "StRD", "scripts/math-stress-v3-sprint.mjs"],
  ["SA3-05", "database", "SI · CODATA 2022", "scripts/math-stress-database.mjs"],
  ["SA3-06", "history", "LCD · CSV · JSON", "scripts/math-stress-ui.mjs"],
  ["SA3-07", "backup", "node scripts/security-v3-qa.mjs", "scripts/security-v3-qa.mjs"],
  ["SA3-08", "verification", "SHA-256", "Documentation/REVIEWER_GUIDE.md"],
];

export const thresholds = [
  ["decimal34", "5 × 10⁻³²", "5 × 10⁻³²"],
  ["binary64", "2 × 10⁻¹²", "2 × 10⁻¹¹"],
  ["v3-solver-deg · v3-solver-rad", "10⁻²⁵", "10⁻²⁵"],
];

export const strd = [
  ["NumAcc1", "x̄ · s", "13"],
  ["NumAcc4", "x̄ · s", "8"],
  ["Pontius", "β₂ · β₁ · β₀ · MSE · R²", "9"],
  ["SiRstv", "ANOVA", "10"],
];

export const books = [
  "Documentation/REVIEWER_GUIDE.md",
  "Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md",
  "Documentation/pbs/V3_CONFORMANCE_MATRIX.md",
  "scripts/math-stress-qa.mjs",
  "scripts/math-stress-v3-sprint.mjs",
  "scripts/math-stress-oracle.py",
];
