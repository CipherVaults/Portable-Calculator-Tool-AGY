#!/usr/bin/env python3
"""
Portable Calculator Tool — Icon Generator
Packages the 1024px desktop masters and the three matching pairs of
transparent and opaque launcher marks. Run node scripts/render-icons.mjs
after changing any of the vector sources.

Usage:
  # Regenerate all Tauri + web icons from the committed exports:
  python scripts/generate-icons.py

  # Verify all packaged icons and built copies after node scripts/build-web.mjs:
  python scripts/generate-icons.py --check

  # Re-extract assets/icon-master.png from a raw square master image first:
  python scripts/generate-icons.py --from-raw /path/to/master.jpg
"""
from __future__ import annotations

import argparse
from io import BytesIO
from pathlib import Path
import struct
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS_MASTER = ROOT / "assets" / "icon-master.png"
ASSETS_WINDOWS = ROOT / "assets" / "icon-obsidian.png"
ASSETS_MASKABLE = ROOT / "assets" / "icon-maskable.png"
TAURI_ICONS = ROOT / "src-tauri" / "icons"
INSTALL_ICONS = ROOT / "web" / "src" / "install-icons"
BUILT_ICONS = ROOT / "target" / "web" / "icons"

PNG_TARGETS: dict[str, int] = {
    "32x32.png": 32,
    "64x64.png": 64,
    "128x128.png": 128,
    "128x128@2x.png": 256,
    "192x192.png": 192,
    "512x512.png": 512,
    "icon.png": 512,
    "Square30x30Logo.png": 30,
    "Square44x44Logo.png": 44,
    "Square71x71Logo.png": 71,
    "Square89x89Logo.png": 89,
    "Square107x107Logo.png": 107,
    "Square142x142Logo.png": 142,
    "Square150x150Logo.png": 150,
    "Square284x284Logo.png": 284,
    "Square310x310Logo.png": 310,
    "StoreLogo.png": 50,
}

ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
FAVICON_SIZES = [16, 32, 48]

# Standard Apple ICNS PNG chunk types
ICNS_ENTRIES: list[tuple[bytes, int]] = [
    (b"icp4", 16),
    (b"icp5", 32),
    (b"icp6", 64),
    (b"ic07", 128),
    (b"ic08", 256),
    (b"ic09", 512),
    (b"ic10", 1024),
]


def extract_master_from_raw(raw_path: Path) -> Image.Image:
    """Mask outer dark background with a 4x-supersampled geometric rounded-rect bezel mask."""
    rgb = Image.open(raw_path).convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    assert px is not None

    # Sample background from the four corners to locate the outer bezel edges cleanly
    corners = [px[4, 4], px[w - 5, 4], px[4, h - 5], px[w - 5, h - 5]]
    bg = tuple(sum(c[i] for c in corners) // 4 for i in range(3))

    def color_dist(c: tuple[int, int, int]) -> int:
        return abs(c[0] - bg[0]) + abs(c[1] - bg[1]) + abs(c[2] - bg[2])

    # Find horizontal and vertical bounds along center axes (avoids drop-shadow fuzz at bottom)
    mid_y = h // 2
    mid_x = w // 2
    xs = [x for x in range(w) if color_dist(px[x, mid_y]) > 28]
    ys = [y for y in range(h) if color_dist(px[mid_x, y]) > 28]
    min_x, max_x = xs[0], xs[-1]
    min_y, max_y = ys[0], ys[-1]

    # Enforce exact square bounds centered on the bezel so the drop shadow below is clipped cleanly
    side = min(max_x - min_x + 1, max_y - min_y + 1)
    # Trim 1px inset inside the outer dark fringe for razor-sharp edge
    cx = (min_x + max_x) / 2.0
    cy = min_y + side / 2.0
    half = (side - 2) / 2.0
    x0 = round(cx - half)
    y0 = round(cy - half)
    x1 = round(cx + half)
    y1 = round(cy + half)

    # 4x supersampled rounded-rectangle alpha mask matching the squircle bezel curvature
    scale_ss = 4
    ss_mask = Image.new("L", (w * scale_ss, h * scale_ss), 0)
    draw = ImageDraw.Draw(ss_mask)
    radius = round((x1 - x0) * 0.195 * scale_ss)
    draw.rounded_rectangle(
        [x0 * scale_ss, y0 * scale_ss, x1 * scale_ss, y1 * scale_ss],
        radius=radius,
        fill=255,
    )
    mask = ss_mask.resize((w, h), Image.Resampling.LANCZOS)

    rgba = rgb.convert("RGBA")
    rgba.putalpha(mask)

    cropped = rgba.crop((x0, y0, x1 + 1, y1 + 1))
    target_inner = 944
    resized = cropped.resize((target_inner, target_inner), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    offset = (1024 - target_inner) // 2
    canvas.paste(resized, (offset, offset), resized)
    return canvas


def encode_png_bytes(im: Image.Image, size: int) -> bytes:
    resized = im if im.size == (size, size) else im.resize((size, size), Image.Resampling.LANCZOS)
    buf = BytesIO()
    resized.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def build_ico(master: Image.Image, dst: Path, sizes: list[int]) -> None:
    """Write a multi-resolution ICO with PNG frames."""
    frames = [(s, encode_png_bytes(master, s)) for s in sizes]
    count = len(frames)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + 16 * count
    entries = bytearray()
    payload = bytearray()
    for size, data in frames:
        dim = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        payload += data
        offset += len(data)
    dst.write_bytes(header + bytes(entries) + bytes(payload))


def build_icns(master: Image.Image, dst: Path) -> None:
    """Write a standard macOS ICNS container with PNG chunks (16..1024)."""
    chunks = bytearray()
    for ostype, size in ICNS_ENTRIES:
        data = encode_png_bytes(master, size)
        chunks += ostype + struct.pack(">I", 8 + len(data)) + data
    total_len = 8 + len(chunks)
    dst.write_bytes(b"icns" + struct.pack(">I", total_len) + bytes(chunks))


def launcher_sources(gold: Image.Image):
    for finish in ("obsidian", "daylight", "retro"):
        base = ROOT / "assets"
        if finish == "obsidian":
            ordinary = gold
        else:
            with Image.open(base / f"icon-{finish}.png", formats=["PNG"]) as source:
                ordinary = source.convert("RGBA")
        with Image.open(base / f"icon-{finish}-maskable.png", formats=["PNG"]) as source:
            cover = source.convert("RGBA")
        if ordinary.size != (1024, 1024) or ordinary.getchannel("A").getextrema() != (0, 255):
            raise ValueError(f"Invalid {finish} transparent mark")
        if cover.size != (1024, 1024) or cover.getchannel("A").getextrema() != (255, 255):
            raise ValueError(f"Invalid {finish} full-bleed mark")
        target = INSTALL_ICONS if finish == "obsidian" else INSTALL_ICONS / finish
        yield target, BUILT_ICONS / finish, ordinary, cover.convert("RGB")


def install_pngs(master: Image.Image, maskable: Image.Image) -> dict[str, tuple[Image.Image, int]]:
    return {
        "192x192.png": (master, 192),
        "512x512.png": (master, 512),
        "favicon-32x32.png": (master, 32),
        "apple-touch-icon.png": (maskable, 180),
        "maskable-192.png": (maskable, 192),
        "maskable-512.png": (maskable, 512),
    }


def icon_source(filename: str, master: Image.Image, windows: Image.Image) -> Image.Image:
    # Keep the existing macOS and Linux package icons.
    return windows if filename.endswith("Logo.png") else master


def generate_all(master: Image.Image, windows: Image.Image) -> None:
    TAURI_ICONS.mkdir(parents=True, exist_ok=True)
    for filename, size in PNG_TARGETS.items():
        out_path = TAURI_ICONS / filename
        out_path.write_bytes(encode_png_bytes(icon_source(filename, master, windows), size))
    build_ico(windows, TAURI_ICONS / "icon.ico", ICO_SIZES)
    build_icns(master, TAURI_ICONS / "icon.icns")
    for directory, _, icon, cover in launcher_sources(windows):
        directory.mkdir(parents=True, exist_ok=True)
        for filename, (source, size) in install_pngs(icon, cover).items():
            (directory / filename).write_bytes(encode_png_bytes(source, size))
        build_ico(icon, directory / "favicon.ico", FAVICON_SIZES)


def check_icons(master: Image.Image, windows: Image.Image) -> None:
    """Decode each size and compare RGBA pixels with the corresponding export."""
    def compare(image: Image.Image, size: int, label: str, source: Image.Image = master) -> None:
        expected = source.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")
        if image.size != expected.size or image.convert("RGBA").tobytes() != expected.tobytes():
            raise ValueError(f"Artwork differs at {label}")

    def check_png(path: Path, size: int, source: Image.Image = master) -> None:
        with Image.open(path, formats=["PNG"]) as image:
            compare(image, size, str(path.relative_to(ROOT)), source)

    def check_ico(path: Path, sizes: list[int], source: Image.Image = master) -> None:
        with Image.open(path, formats=["ICO"]) as image:
            if image.ico.nb_items != len(sizes) or image.ico.sizes() != {(s, s) for s in sizes}:
                raise ValueError(f"Unexpected ICO directory in {path.relative_to(ROOT)}")
            for size in sizes:
                compare(image.ico.getimage((size, size)), size, f"{path.relative_to(ROOT)} {size}", source)

    for filename, size in PNG_TARGETS.items():
        check_png(TAURI_ICONS / filename, size, icon_source(filename, master, windows))
    check_ico(TAURI_ICONS / "icon.ico", ICO_SIZES, windows)
    with (TAURI_ICONS / "icon.icns").open("rb") as handle:
        magic, length = struct.unpack(">4sI", handle.read(8))
        if magic != b"icns" or length != (TAURI_ICONS / "icon.icns").stat().st_size:
            raise ValueError("Invalid ICNS header")
        for tag, size in ICNS_ENTRIES:
            chunk, length = struct.unpack(">4sI", handle.read(8))
            if chunk != tag or length <= 8:
                raise ValueError("Invalid ICNS directory")
            with Image.open(BytesIO(handle.read(length - 8))) as image:
                compare(image, size, f"ICNS {size}")
        if handle.read(1):
            raise ValueError("Unexpected ICNS data")
    for directory, built, icon, cover in launcher_sources(windows):
        for folder in (directory, built):
            for filename, (source, size) in install_pngs(icon, cover).items():
                check_png(folder / filename, size, source)
            check_ico(folder / "favicon.ico", FAVICON_SIZES, icon)
    print("icons OK: desktop PNGs, ICO frames, ICNS chunks and three complete source and built launcher sets")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Portable Calculator Tool icons.")
    parser.add_argument("--check", action="store_true", help="Verify committed and built web artwork without writing files")
    parser.add_argument(
        "--from-raw",
        type=Path,
        default=None,
        help="Optional raw square image to extract into assets/icon-master.png first.",
    )
    args = parser.parse_args()

    if args.check and args.from_raw is not None:
        parser.error("--check uses the committed masters")
    with Image.open(ASSETS_MASKABLE, formats=["PNG"]) as source:
        if source.size != (1024, 1024) or source.convert("RGBA").getchannel("A").getextrema() != (255, 255):
            parser.error("Expected an opaque 1024px square icon-maskable.png")

    if args.from_raw is not None:
        master = extract_master_from_raw(args.from_raw)
        ASSETS_MASTER.parent.mkdir(parents=True, exist_ok=True)
        master.save(ASSETS_MASTER, format="PNG", optimize=True)
        print(f"generate-icons: extracted {ASSETS_MASTER.relative_to(ROOT)} (1024x1024 RGBA)")
    else:
        if not ASSETS_MASTER.exists():
            raise SystemExit(f"Missing {ASSETS_MASTER}; pass --from-raw <image> first.")
        with Image.open(ASSETS_MASTER, formats=["PNG"]) as source:
            master = source.convert("RGBA")

    if master.size != (1024, 1024) or master.getchannel("A").getextrema() != (0, 255):
        parser.error("Expected a 1024px square icon-master.png with transparent and opaque pixels")
    with Image.open(ASSETS_WINDOWS, formats=["PNG"]) as source:
        windows = source.convert("RGBA")
    if windows.size != (1024, 1024) or windows.getchannel("A").getextrema() != (0, 255):
        parser.error("Expected a 1024px square Windows mark with transparent corners")
    if args.check:
        check_icons(master, windows)
        return
    generate_all(master, windows)
    print(
        f"generate-icons OK: {len(PNG_TARGETS)} PNGs + icon.ico ({len(ICO_SIZES)} sizes) + "
        f"icon.icns ({len(ICNS_ENTRIES)} sizes) in src-tauri/icons/ and 3 launcher sets in web/src/install-icons/."
    )


if __name__ == "__main__":
    main()
