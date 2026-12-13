#!/usr/bin/env python3
"""Render Beam's macOS DMG background (660×400) for Tauri bundler.

Requires Pillow. Fonts fall back through Inter → Noto Sans → default.
Re-run after editing this script:

  python3 src-tauri/dmg/render-background.py
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

WIDTH = 660
HEIGHT = 400
OUT = Path(__file__).with_name("background.png")

# Beam dark theme tokens (see src/styles.css / docs/ui-ux.md).
WINDOW = (22, 23, 26)  # #16171a
PANEL = (30, 32, 36)  # #1e2024
RAISED = (39, 41, 47)  # #27292f
TEXT = (242, 243, 245)  # #f2f3f5
MUTED = (152, 156, 166)  # #989ca6
ACCENT = (140, 180, 248)  # #8cb4f8
ACCENT_SOFT = (140, 180, 248, 48)
LINE = (255, 255, 255, 18)

# Match tauri.conf.json bundle.macOS.dmg icon centers.
APP_POS = (180, 170)
APPS_POS = (480, 170)


def load_font(size: int, weight: str = "regular") -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    names = {
        "regular": [
            "/usr/share/fonts/truetype/macos/Inter-Regular.ttf",
            "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "C:/Windows/Fonts/segoeui.ttf",
        ],
        "semibold": [
            "/usr/share/fonts/truetype/macos/Inter-SemiBold.ttf",
            "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
            "C:/Windows/Fonts/segoeuib.ttf",
        ],
    }
    for path in names[weight]:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def lerp(a: tuple[int, ...], b: tuple[int, ...], t: float) -> tuple[int, ...]:
    return tuple(int(x + (y - x) * t) for x, y in zip(a, b))


def paint_backdrop(img: Image.Image) -> None:
    """Subtle vertical charcoal wash with a cool accent glow behind the icons."""
    px = img.load()
    assert px is not None
    cx, cy = WIDTH // 2, 150
    for y in range(HEIGHT):
        v = y / (HEIGHT - 1)
        base = lerp(WINDOW, PANEL, v * 0.55)
        for x in range(WIDTH):
            dx = (x - cx) / 280
            dy = (y - cy) / 160
            glow = max(0.0, 1.0 - (dx * dx + dy * dy))
            cool = lerp(base, (36, 42, 58), glow * 0.35)
            px[x, y] = cool


def draw_rounded_rect(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    radius: int,
    fill: tuple[int, ...],
) -> None:
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def draw_arrow(draw: ImageDraw.ImageDraw, y: int) -> None:
    left = APP_POS[0] + 70
    right = APPS_POS[0] - 70
    mid = (left + right) // 2
    draw.line((left, y, right - 14, y), fill=ACCENT + (220,), width=3)
    draw.polygon(
        [(right - 18, y - 9), (right, y), (right - 18, y + 9)],
        fill=ACCENT,
    )
    # Soft underline under the shaft for a bit of depth.
    draw.line((left, y + 1, mid, y + 1), fill=ACCENT_SOFT, width=1)


def draw_centered(
    draw: ImageDraw.ImageDraw,
    text: str,
    y: int,
    font: ImageFont.ImageFont,
    fill: tuple[int, ...],
) -> None:
    bbox = draw.textbbox((0, 0), text, font=font)
    width = bbox[2] - bbox[0]
    draw.text(((WIDTH - width) / 2, y), text, font=font, fill=fill)


def main() -> None:
    img = Image.new("RGB", (WIDTH, HEIGHT), WINDOW)
    paint_backdrop(img)
    overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    # Quiet top brand strip.
    draw_rounded_rect(draw, (24, 18, WIDTH - 24, 58), 12, (*RAISED, 140))
    draw.rounded_rectangle((24, 18, WIDTH - 24, 58), radius=12, outline=LINE, width=1)

    title = load_font(18, "semibold")
    subtitle = load_font(12, "regular")
    instruction = load_font(15, "semibold")
    hint = load_font(11, "regular")

    draw_centered(draw, "Beam", 26, title, TEXT)
    draw_centered(draw, "Keyboard-first launcher", 44, subtitle, MUTED)

    # Leave the icon centers empty — Finder draws Beam.app and Applications there.
    # Keep decoration out of roughly (180±64, 170±80) and (480±64, 170±80).
    draw_arrow(draw, APP_POS[1])

    draw_centered(draw, "Drag Beam to Applications", 262, instruction, TEXT)

    # Gatekeeper guidance — accurate for unsigned / ad-hoc signed builds.
    tip_box = (28, 300, WIDTH - 28, HEIGHT - 20)
    draw_rounded_rect(draw, tip_box, 12, (*RAISED, 170))
    draw.rounded_rectangle(tip_box, radius=12, outline=LINE, width=1)
    draw_centered(
        draw,
        "If macOS blocks Beam as from an unidentified developer:",
        314,
        hint,
        MUTED,
    )
    draw_centered(
        draw,
        "System Settings → Privacy & Security → scroll down → Open Anyway",
        334,
        hint,
        ACCENT,
    )
    draw_centered(
        draw,
        "Builds are not notarized. Allow Beam once, then open it from Applications.",
        354,
        hint,
        MUTED,
    )

    composed = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    composed.save(OUT, format="PNG", optimize=True)
    print(f"Wrote {OUT} ({WIDTH}x{HEIGHT})")


if __name__ == "__main__":
    main()
