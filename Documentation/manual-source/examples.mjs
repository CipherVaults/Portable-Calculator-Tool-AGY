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
];

export const keys = {
  enter: "Enter", workspaces: "Alt+1 … Alt+6", palette: "Ctrl+K", mini: "Ctrl+Shift+M",
  store: "MS", recall: "MR", home: "HOME", solve: "G-Solv", ok: "OK", exe: "EXE",
  back: "↶", shift: "SHIFT", alpha: "ALPHA", format: "FORMAT", catalog: "CATALOG",
  tools: "TOOLS", dock: "Ctrl+H",
};

export const values = {
  quick: "2 + 3", five: "5", standard: "2 + 3 = 5", percent: "200 + 10 % = 220",
  curve: "y₁ = x² − 4", minusTwo: "−2", one: "1", vertex: "(0, −4)", roots: "x = −2, x = 2",
  hex: "FF", u255: "255", negOne: "−1", sevenF: "7F", cold: "−40",
  basic: "380 × 590", wide: "655 × 590", sciSize: "336 × 754",
  dateLo: "0001-01-01", dateHi: "9999-12-31", years: "1900–2199",
  secondCurve: "y₂ = 0", negativeRoot: "√(−9) = 3i",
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

export const examples = {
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
