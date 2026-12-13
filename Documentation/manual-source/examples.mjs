// Canonical inputs and results. App labels come from the same catalog as the controls.
export const languageMenu = [
  ["en", "EN", "English"], ["ar", "العربية", "العربية"], ["es", "ES", "Español"],
  ["fr", "FR", "Français"], ["de", "DE", "Deutsch"], ["pt-BR", "PT-BR", "Português do Brasil"],
  ["it", "IT", "Italiano"], ["ru", "RU", "Русский"], ["tr", "TR", "Türkçe"],
  ["zh-Hans", "中文", "简体中文"], ["ja", "日本語", "日本語"], ["ko", "한국어", "한국어"],
];

export const chapterOrder = [
  "quick-start", "standard", "scientific", "programmer", "units",
  "date-countdown", "percentage", "minis-dock", "appearance", "shortcuts-privacy",
  "worksheet-lists", "database", "financial", "graph-sketch", "trials-sheets", "graph-3d", "statistics-lab", "geometry",
];

export const keys = {
  enter: "Enter", workspaces: "Alt+1 … Alt+6", palette: "Ctrl+K", mini: "Ctrl+Shift+M",
  store: "MS", recall: "MR", home: "HOME", solve: "G-Solv", ok: "OK", exe: "EXE",
  back: "↶", shift: "SHIFT", alpha: "ALPHA", format: "FORMAT", catalog: "CATALOG",
  tools: "TOOLS", dock: "Ctrl+H",
  ac: "AC", editKeys: "← →", continueKeys: "× 4 EXE",
  logKeys: "SHIFT ▫ˣ 2 → 16 EXE", rootKeys: "SHIFT √▫ 5 → 32 EXE",
};

export const values = {
  motion: "H = V·T − 0.5·G·T²", motionData: "H = 14, T = 2, G = 9.8", velocity: "V = 16.8",
  seqLab: "Seq(x²,x,1,5)", doubleList: "List 1 × 2",
  quick: "2 + 3", five: "5", standard: "2 + 3 = 5", percent: "200 + 10 % = 220",
  ans: "Ans", ansChain: "2 EXE · Ans × 3 EXE · Ans + 1 EXE", updated: "5, 15, 16",
  two: "2", seven: "7", fourteen: "14", sixteen: "16",
  logValue: "log₂(16) = 4", rootValue: "⁵√32 = 2", logText: "log(16,2)", rootText: "root(32,5)",
  curve: "y₁ = x² − 4", minusTwo: "−2", one: "1", vertex: "(0, −4)", roots: "x = −2, x = 2",
  hex: "FF", u255: "255", negOne: "−1", sevenF: "7F", cold: "−40",
  basic: "380 × 590", wide: "655 × 590", sciSize: "336 × 754",
  dateLo: "0001-01-01", dateHi: "9999-12-31", years: "1900–2199",
  secondCurve: "y₂ = 0", negativeRoot: "√(−9) = 3i",
  plane3d: "ax + by + cz = d", surface3d: "Z = f(X,Y)",
  profileX: "y = f(x)", profileY: "x = f(y)",
};

// Physical deck order is fixed on the handheld in every language, including Arabic.
export const hardwareRows = [
  "ON · HOME · |← · ↑ · →| · ⇈",
  "SETTINGS · ↶ · ← · OK · → · ⇊",
  "SHIFT · ALPHA · VARIABLE · ↓ · CATALOG · TOOLS",
  "x · ▫/▫ · √▫ · ▫ˣ · ▫² · eˣ",
  ", · sin · cos · tan · ( · )",
  "7 · 8 · 9 · ⌫ · AC",
  "4 · 5 · 6 · × · ÷",
  "1 · 2 · 3 · + · −",
  "0 · . · ×10ˣ · FORMAT · EXE",
];

export const afterResultExamples = [
  ["modal.settings.useResult", ["2 + 3 EXE", "× 4 EXE"], "5 × 4 = 20"],
  ["modal.settings.editFormula", ["2 + 3 EXE", "× 4 EXE"], "2 + 3 × 4 = 14"],
  ["modal.settings.useResult", ["2 + 3 EXE", "7 EXE"], "7"],
  ["modal.settings.editFormula", ["2 + 3 EXE", "7 EXE"], "2 + 37 = 39"],
];

export const examples = {
  geometry: [
    ["geo.lockAngle", "A(0,0), B(3,0), C(0,4), ∠BAC = 90°", "AB² + AC² = BC² = 25"],
    ["geo.tangent", "x² + y² = 25, T(3,4)", "3x + 4y = 25"],
    ["geo.dilate", "A = 6, k = 2", "A′ = 24"],
    ["geo.expression", "@1 = 24, @2 = 6", "@1 / @2 = 4"],
    ["geo.record", "P(t) = (5 cos(2πt), 5 sin(2πt)), M = (O + P)/2", "t = 0.25 → M(0, 2.5)"],
  ],
  "statistics-lab": [
    ["lab.fill", "Seq(x^2,x,1,5)", "{1, 4, 9, 16, 25}"],
    ["lab.models", "X = {1,2,3,4}, Y = {3,5,7,9}", "ŷ = 2x + 1, r² = 1, ŷ(5) = 11"],
    ["lab.residuals", "ŷ = 2x + 1, Y = {3,5,7,9}", "{0, 0, 0, 0}"],
    ["lab.tests", "Z · n = 36, x̄ = 104, σ = 12, H₁: μ > 100", "z = 2, p ≈ 0.0227501"],
    ["lab.intervals", "Z · n = 36, x̄ = 104, σ = 12, 95%", "[100.0801, 107.9199]"],
    ["lab.contributions", "O = {12,18}, E = {15,15}", "{0.6, 0.6}, χ² = 1.2"],
    ["lab.interaction", "A₁B₁ = {1,3}, A₂B₁ = {5,7}, A₁B₂ = {2,4}, A₂B₂ = {10,12}", "B₁: 2 → 6, B₂: 3 → 11"],
  ],
  "graph-3d": [
    ["g3.sphere", "x² + y² + z² = 25, z = 3", "x² + y² = 16"],
    ["g3.cylinder", "C = (0, 0, 0), u = (0, 0, 1), r = 2, h = 6, x = 0", "max(|y|/2, |z|/3) = 1"],
    ["g3.cone", "x² + y² = z²/4, 0 ≤ z ≤ 4, z = 2", "x² + y² = 1"],
    ["g3.explicit", "z = x² − y², (x, y) = (3, 2)", "z = 5"],
    ["g3.explicit", "z = 1/(y − 0.1), x = 0", "z(y − 0.1) = 1, y ≠ 0.1"],
    ["g3.curve", "r(s) = (cos(s), sin(s), s), s = 0", "(1, 0, 0)"],
    ["g3.curve", "r(s) = (cos(s), sin(s), s), −1 ≤ s ≤ 4, x = −1", "(−1, 0, π)"],
    ["g3.parametric", "r(s,t) = ((2+cos(t))cos(s), (2+cos(t))sin(s), sin(t)), 0 ≤ s,t ≤ 2π, z = 1", "x² + y² = 4"],
    ["g3.revolveX", "y = x, 0 ≤ x ≤ 3, x = 2", "y² + z² = 4"],
    ["g3.revolveX", "y = 1, −2 ≤ x ≤ 2, y = −1", "(x, −1, 0), −2 ≤ x ≤ 2"],
    ["g3.revolveY", "x = 2, 0 ≤ y ≤ 3, y = 1", "x² + z² = 4"],
    ["g3.intersect", "(1, 2, 0) + t(1, 0, 1), z = 2", "(3, 2, 2), 45°, d = 0"],
    ["g3.point", "(0, 0, 0) + t(1, 2, 3), z = 2", "(2/3, 4/3, 2)"],
    ["g3.orthogonal", "x = 1, z = 2", "(1, 0, 2) + t(0, 1, 0), 90°, d = 0"],
    ["g3.skew", "(t, 0, 0), (0, s, 2)", "90°, d = 2"],
  ],
  "worksheet-lists": [
    ["lcd.calculate", "−2^2 · (−2)^2", "−4 · 4"],
    ["=Factor", "Factor(360)", "2³ × 3² × 5"],
    ["=▶Simp", "18/24 ▶Simp 3", "6/8"],
    ["=d²/dx²", "f(x) = x³, x = 2", "≈ 12"],
    ["=SolveN", "SolveN(x²−4,−3,3)", "{−2, 2}"],
    ["=Seq", "Seq(x²,x,1,3) → List 1", "{1, 4, 9}"],
    ["=Cuml", "Cuml(List 1)", "{1, 5, 14}"],
    ["=Percent", "Percent({1,3})", "{25, 75}"],
    ["=ΔList", "ΔList(List 1)", "{3, 5}"],
    ["=List", "List 1 × 2", "{2, 8, 18}"],
    ["=A", "A = 3; 12 ÷ 2A", "2"],
    ["=×10ˣ", "100 ÷ 2 × 10²", "5000"],
    ["=ᴇ", "100 ÷ (2 ᴇ 2)", "0.5"],
    ["=VARIABLE", "1, 2, 3 → x̄", "Xbar = 2"],
    ["=VARIABLE", "F Result · R Result", "FResult[1,1] · RResult[1,1]"],
    ["=VARIABLE", "Sim Result · Ply Result", "SimResult[1,1] · PlyResult[1,1]"],
  ],
  database: [
    ["=Z", "26", "Fe"],
    ["=IUPAC 2021", "Au", "196.966570"],
    ["=CODATA 2022", "c", "299792458 m s⁻¹"],
    ["=CODATA 2022", "h", "6.62607015 × 10⁻³⁴ J Hz⁻¹"],
  ],
  financial: [
    ["finance.simple", "PV = −3000, I% = 5, n = 730, D/Y = 365", "SI = 300, SFV = 3300"],
    ["finance.tvm", "PV = 1200, n = 24, FV = 0, I% = 0", "PMT = −50"],
    ["finance.cash", "CF = {−100, 0, 121}", "IRR = 10%"],
    ["finance.amortization", "PV = 1000, PMT = −90, I% = 12, P/Y = C/Y = 12, PM1 = PM2 = 2", "BAL = 839.2, INT = −9.2, PRN = −80.8"],
    ["finance.conversion", "APR = 12%, C/Y = 2", "EFF = 12.36%"],
    ["finance.margin", "CST = 80, SEL = 100", "MRG = 20%"],
    ["finance.days", "2024-02-29 → 2024-03-31", "D/Y 365 → 31 · D/Y 360 → 30"],
    ["finance.depreciation", "SYD, PV = 12000, FV = 0, n = 5, Y−1 = 12", "4000, 3200, 2400, 1600, 800"],
    ["finance.bond", "2024-06-01 → 2028-12-15; RDV = 100, CPN = 3, YLD = 4, M = 2, D/Y = 365", "PRC ≈ −95.886162"],
  ],
  "graph-sketch": [
    ["=∩", "y ≥ x, y < 2", "(0,1) ∈ R"],
    ["=x = f(y)", "x = y², y = −2", "(4, −2)"],
    ["=y₁(y₂)", "y₁ = x², y₂ = x+1", "y₁(y₂(2)) = 9"],
    ["=A", "Ax²−1, [A=1,2,3]", "x = 2 ⇒ 3, 7, 11"],
    ["=x ∈ [a,b]", "x², [0,2]", "(0,0) … (2,4)"],
  ],
  "trials-sheets": [
    ["=P(X=k)", "p = 0.25, k = 2", "0.1875"],
    ["=P(X=k)", "N = 10, K = 4, n = 3, k = 2", "0.3"],
    ["lcd.recursion", "a(n+1) = 2a(n), a₀ = 1", "(1,2), (2,4), (4,8)"],
    ["=CellIf", "A1 = 2; =CellIf(A1,7,9)", "7"],
    ["=CellProd", "A1 = 2, A2 = 3; =CellProd(A1:A2)", "6"],
    ["=Grab", "A1 = 2; =Grab(A1)", "2"],
  ],
  scientific: [
    ["lcd.calculate", "1/3 + 1/6", "1/2"],
    ["lcd.stats", "1, 2, 3, 4", "n = 4, x̄ = 2.5"],
    ["sci.distribution", "μ = 0, σ = 1, x = 0", "Φ(0) = 0.5"],
    ["lcd.sheet", "A1: 2, B1: 6, C1: =A1*B1", "C1 = 12"],
    ["lcd.graphTable", "y₁ = x² − 4, x = 2", "y₁ = 0"],
    ["lcd.dynamic", "y = A·sin(x), x = π/2 (RAD)", "A = 2 ⇒ y = 2"],
    ["lcd.conic", "x²/25 + y²/9 = 1", "c = 4, e = 0.8"],
    ["lcd.projected", "x = cos(t), y = sin(t)", "t = 0 ⇒ (1, 0)"],
    ["lcd.recursion", "a₀ = 0, a₁ = 1, aₙ₊₂ = aₙ₊₁ + aₙ", "0, 1, 1, 2, 3, 5"],
    ["sci.equation", "x³ − 6x² + 11x − 6 = 0", "x ∈ {1, 2, 3}"],
    ["lcd.inequality", "x² − 5x + 6 < 0", "2 < x < 3"],
    ["sci.matrix", "A = [(1, 2), (3, 4)]", "det(A) = −2"],
    ["sci.calculus", "∫₀¹ x² dx", "≈ 0.3333333333"],
    ["sci.complex", "(3 + 4i)/(1 − 2i)", "−1 + 2i"],
    ["=TOOLS → Base-N", "DEC 31", "HEX 1F, BIN 11111"],
  ],
  programmer: [
    ["=AND", "1100 AND 1010", "1000"], ["=OR", "1100 OR 1010", "1110"],
    ["=XOR", "1100 XOR 1010", "0110"], ["=NOT", "NOT 00001100", "11110011"],
    ["=NAND", "00001100 NAND 00001010", "11110111"],
    ["=NOR", "00001100 NOR 00001010", "11110001"],
  ],
  units: [
    ["length", "1 in", "0.0254 m"], ["mass", "1 lb", "0.45359237 kg"],
    ["temperature", "−40 °C", "−40 °F"], ["area", "1 ha", "10 000 m²"],
    ["volume", "1 L", "1000 mL"], ["speed", "36 km/h", "10 m/s"],
    ["time", "1 h", "3600 s"], ["data", "1 KiB", "1024 B"],
    ["energy", "1 kWh", "3 600 000 J"], ["power", "1 kW", "1000 W"],
    ["pressure", "1 bar", "100 000 Pa"], ["angle", "180°", "≈ 3.14159265359 rad"],
  ].map(([id, input, output]) => ["units.cat." + id, input, output]),
  "date-countdown": [
    ["date.countdown.title", "2024-02-28 12:00 → 2024-03-01 12:00", "48 h"],
    ["date.between.title", "2024-02-28 → 2024-03-01", "48 h"],
    ["date.add.title", "2024-01-31 + 1 M", "2024-02-29"],
    ["date.business.title", "2024-05-06 → 2024-05-07", "1"],
    ["date.age.title", "2000-01-01 → 2024-01-01", "24"],
    ["date.info.title", "2024-01-01", "ISO 2024-W01-1"],
  ],
  percentage: [
    ["change", "80 → 100", "+25%"], ["percent", "25 / 200", "12.5%"],
    ["what", "15%, 80", "12"], ["discount", "120, 25%", "90"],
    ["base", "30, 15%", "200"], ["markup", "80, 100", "25% / 20%"],
    ["tax", "100, +15%", "115"], ["tip", "100, 20%, 4", "30"],
  ].map(([id, input, output]) => ["percent." + id + ".title", input, output]),
};

export const shortcuts = [
  ...["Standard", "Scientific", "Programmer", "Units", "Date", "Percent"]
    .map((tool, i) => ["Alt+" + (i + 1), "shortcut.switch" + tool]),
  ["Ctrl+K / ⌘K", "shortcut.openPalette"], ["Ctrl+H", "shortcut.toggleDock"],
  ["Alt+H", "shortcut.jumpHistory"], ["Ctrl+Shift+M", "shortcut.openMini"],
  ["Alt+S", "shortcut.openSettings"], ["? / F1", "shortcut.openHelp"],
  ["Ctrl+Z", "shortcut.undoDelete"], ["Esc", "shortcut.closeModal"],
];
