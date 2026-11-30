#!/usr/bin/env python3
"""
Portable Calculator Tool — Icon Generator
Generates assets/icon-master.png (1024x1024 transparent-corner RGBA) and all
src-tauri/icons/* (PNGs, multi-res ICO, valid macOS ICNS) + PWA PNGs (192, 512).

Usage:
  # Regenerate all Tauri + PWA icons from committed assets/icon-master.png:
  python scripts/generate-icons.py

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
TAURI_ICONS = ROOT / "src-tauri" / "icons"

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


def build_ico(master: Image.Image, dst: Path) -> None:
    """Write a standard multi-resolution PNG-compressed Windows ICO (16..256)."""
    frames: list[tuple[int, bytes]] = [(s, encode_png_bytes(master, s)) for s in ICO_SIZES]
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


def generate_all(master: Image.Image) -> None:
    TAURI_ICONS.mkdir(parents=True, exist_ok=True)
    for filename, size in PNG_TARGETS.items():
        out_path = TAURI_ICONS / filename
        out_path.write_bytes(encode_png_bytes(master, size))
    build_ico(master, TAURI_ICONS / "icon.ico")
    build_icns(master, TAURI_ICONS / "icon.icns")


def check_icons(master: Image.Image) -> None:
    """Decode every packaged size and compare its RGBA pixels with the master."""
    if master.size != (1024, 1024) or master.getchannel("A").getextrema() != (0, 255):
        raise ValueError("Expected a 1024px master with transparent and opaque pixels")

    def compare(image: Image.Image, size: int, label: str) -> None:
        expected = master.resize((size, size), Image.Resampling.LANCZOS)
        if image.size != expected.size or image.convert("RGBA").tobytes() != expected.tobytes():
            raise ValueError(f"Artwork differs at {label}")

    for filename, size in PNG_TARGETS.items():
        with Image.open(TAURI_ICONS / filename) as image:
            compare(image, size, filename)
    with Image.open(TAURI_ICONS / "icon.ico") as image:
        if image.ico.sizes() != {(s, s) for s in ICO_SIZES}:
            raise ValueError("Incomplete ICO directory")
        for size in ICO_SIZES:
            compare(image.ico.getimage((size, size)), size, f"ICO {size}")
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
    for size in (192, 512):
        with Image.open(ROOT / "target" / "web" / "icons" / f"{size}x{size}.png") as image:
            compare(image, size, f"PWA {size}")
    print("icons OK: 1024px master, 17 PNGs, 7 ICO frames, 7 ICNS chunks and 2 built PWA icons")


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

    if args.check:
        if args.from_raw is not None:
            parser.error("--check uses the committed master")
        with Image.open(ASSETS_MASTER) as source:
            check_icons(source.convert("RGBA"))
        return

    if args.from_raw is not None:
        master = extract_master_from_raw(args.from_raw)
        ASSETS_MASTER.parent.mkdir(parents=True, exist_ok=True)
        master.save(ASSETS_MASTER, format="PNG", optimize=True)
        print(f"generate-icons: extracted {ASSETS_MASTER.relative_to(ROOT)} (1024x1024 RGBA)")
    else:
        if not ASSETS_MASTER.exists():
            raise SystemExit(f"Missing {ASSETS_MASTER}; pass --from-raw <image> first.")
        master = Image.open(ASSETS_MASTER).convert("RGBA")

    generate_all(master)
    print(
        f"generate-icons OK: emitted {len(PNG_TARGETS)} PNGs + icon.ico ({len(ICO_SIZES)} sizes) + icon.icns ({len(ICNS_ENTRIES)} sizes) in src-tauri/icons/."
    )


if __name__ == "__main__":
    main()
