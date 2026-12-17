# Portable Calculator Tool artwork

[The app icon](icon-master.svg) combines the initial P, an open display and two equal bars. [The horizontal logo](logo.svg) includes the full project name as original paths. It is drawn for a light background. Use the icon alone at small sizes. The project artwork is distributed under the repository license.

One 128-unit grid defines the icon. The 45 × 16 display and the 7-unit gap between the two bars need to stay open. The Main, Mini and About surfaces use the same 1024 × 1024 vector master as the launcher. The graphite case, teal P and amber equals sign keep their colors across themes. The web build copies the SVG into the offline cache and embeds it in the standalone file. A Mini keeps the mark whenever the translated tabs and window controls leave room. Check the 18, 24 and 44 pixel instances in all themes, including forced colors.

## Rebuild the artwork

Use Node, cargo-tauri 2.12.4 and Python with Pillow. Run from the project root in PowerShell. The first command renders two 1024 px PNGs from the editable SVG. The desktop export has transparent corners. The full-bleed export keeps the artwork inside the circular mask for installation on phones. Ordinary builds use the committed outputs.

```powershell
node scripts/render-icons.mjs
python -B scripts/generate-icons.py
node scripts/build-web.mjs
python -B scripts/generate-icons.py --check
node scripts/check-web.mjs
```

The pixel comparison covers native PNGs, ICO and ICNS frames, browser and phone assets, and their built web copies. Also inspect the actual window icon, the browser tab and the launch icon at their intended sizes. An installed shortcut may retain a previously cached icon.
