#!/usr/bin/env python3
"""Render Beam's macOS DMG background for Tauri bundler.

Produces:
  background.png       660×436 @ 72 DPI (1×)
  background@2x.png    1320×872 @ 144 DPI (2×)
  background.tiff      multi-resolution TIFF for Retina Finder windows

Note on Finder window geometry:
  `bundle.macOS.dmg.windowSize` sets Finder's outer window bounds, which
  include Finder's ~28–32pt window title bar. The background image is anchored
  at (0, 0) of the inner content view, so the visible bottom edge in Finder is
  around `HEIGHT - 32` (~404pt). All foreground cards stay above y=366 so there
  is ~38pt of clean bottom margin inside the live Finder window.

Uses Beam's light theme so Finder's dark icon labels ("Beam", "Applications")
stay readable. Re-run after editing:

  python3 src-tauri/dmg/render-background.py

Requires Pillow. On macOS, also requires `tiffutil` (ships with Xcode CLT).
"""

from __future__ import annotations

import math
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

# Logical window size — must match tauri.conf.json bundle.macOS.dmg.windowSize.
WIDTH = 660
HEIGHT = 436
# Render 4× supersampled, then downscale with LANCZOS for crisp Retina anti-aliasing.
SCALE = 4

DIR = Path(__file__).resolve().parent
OUT_1X = DIR / "background.png"
OUT_2X = DIR / "background@2x.png"
OUT_TIFF = DIR / "background.tiff"

# Beam light theme & surface tokens (harmonized with src/styles.css).
CANVAS_TOP = (248, 250, 253)      # #f8fafd
CANVAS_BOTTOM = (237, 242, 249)   # #edf2f9
PANEL = (255, 255, 255)           # #ffffff
TEXT = (22, 24, 29)               # #16181d
MUTED = (90, 96, 108)             # #5a606c
SUBTLE = (108, 114, 126)          # #6c727e
ACCENT = (53, 98, 166)            # #3562a6
ACCENT_BRIGHT = (108, 158, 238)   # #6c9eee
ACCENT_DEEP = (38, 79, 142)       # #264f8e

# Match tauri.conf.json bundle.macOS.dmg icon centers (logical points).
APP_POS = (180, 158)
APPS_POS = (480, 158)


def s(v: float) -> int:
    return int(round(v * SCALE))


def load_font(
    size: float,
    weight: str = "regular",
    rounded: bool = False,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Load SF Pro / SF Pro Rounded on macOS with variable weight support, plus cross-OS fallbacks."""
    px = s(size)
    weight_num = {"regular": 410, "medium": 520, "semibold": 630, "bold": 700}[weight]

    var_candidates: list[str] = []
    if rounded:
        var_candidates.append("/System/Library/Fonts/SFNSRounded.ttf")
    var_candidates.extend(
        [
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/SFNSRounded.ttf",
        ]
    )

    for path in var_candidates:
        try:
            font = ImageFont.truetype(path, size=px)
            axes = font.get_variation_axes()
            if axes:
                values = []
                for ax in axes:
                    name = ax.get("name", b"")
                    if name == b"Weight":
                        values.append(
                            max(ax["minimum"], min(ax["maximum"], weight_num))
                        )
                    elif name == b"Optical Size":
                        opt = max(ax["minimum"], min(ax["maximum"], int(round(size))))
                        values.append(opt)
                    else:
                        values.append(ax["default"])
                font.set_variation_by_axes(values)
            return font
        except Exception:
            continue

    static_fallbacks = {
        "regular": [
            ("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", None),
            ("/System/Library/Fonts/Supplemental/Arial.ttf", None),
            ("C:/Windows/Fonts/segoeui.ttf", None),
        ],
        "medium": [
            ("/usr/share/fonts/truetype/noto/NotoSans-Medium.ttf", None),
            ("/System/Library/Fonts/Supplemental/Arial.ttf", None),
            ("C:/Windows/Fonts/seguisb.ttf", None),
        ],
        "semibold": [
            ("/usr/share/fonts/truetype/noto/NotoSans-SemiBold.ttf", None),
            ("/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf", None),
            ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", None),
            ("C:/Windows/Fonts/segoeuib.ttf", None),
        ],
        "bold": [
            ("/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf", None),
            ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", None),
            ("C:/Windows/Fonts/segoeuib.ttf", None),
        ],
    }
    for path, index in static_fallbacks[weight]:
        try:
            kwargs: dict = {"size": px}
            if index is not None:
                kwargs["index"] = index
            return ImageFont.truetype(path, **kwargs)
        except OSError:
            continue
    return ImageFont.load_default()


def lerp_color(
    a: tuple[int, int, int], b: tuple[int, int, int], t: float
) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    return (
        int(round(a[0] + (b[0] - a[0]) * t)),
        int(round(a[1] + (b[1] - a[1]) * t)),
        int(round(a[2] + (b[2] - a[2]) * t)),
    )


def make_backdrop() -> Image.Image:
    """Airy porcelain canvas with a soft 5-ray light-beam wash and fine dot-grid texture."""
    w, h = s(WIDTH), s(HEIGHT)

    # 1. Vertical gradient strip stretched horizontally (instant in C).
    strip = Image.new("RGB", (1, h))
    strip_px = strip.load()
    assert strip_px is not None
    for y in range(h):
        strip_px[0, y] = lerp_color(CANVAS_TOP, CANVAS_BOTTOM, y / max(1, h - 1))
    base = strip.resize((w, h), Image.Resampling.NEAREST).convert("RGBA")

    # 2. Ambient color washes + subtle 5-ray scattered beam homage (matches Beam's icon motif).
    beams = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(beams)

    # Soft sky glow upper-left & soft periwinkle glow upper-right.
    bdraw.ellipse(
        (s(-90), s(-70), s(330), s(260)),
        fill=(188, 214, 255, 68),
    )
    bdraw.ellipse(
        (s(340), s(10), s(740), s(310)),
        fill=(206, 223, 252, 58),
    )

    # Five subtle scattered light rays fanning from top-left corner.
    origin = (s(-30), s(-28))
    ray_specs = [
        (10, 17, 34),
        (22, 31, 48),
        (36, 46, 56),
        (52, 61, 42),
        (67, 75, 28),
    ]
    reach = s(900)
    for deg_a, deg_b, alpha in ray_specs:
        ra = math.radians(deg_a)
        rb = math.radians(deg_b)
        p1 = (origin[0] + int(reach * math.cos(ra)), origin[1] + int(reach * math.sin(ra)))
        p2 = (origin[0] + int(reach * math.cos(rb)), origin[1] + int(reach * math.sin(rb)))
        bdraw.polygon([origin, p1, p2], fill=(255, 255, 255, alpha))

    beams = beams.filter(ImageFilter.GaussianBlur(radius=s(26)))
    base = Image.alpha_composite(base, beams)

    # 3. Delicate architectural dot-grid texture across the middle field (fades toward edges).
    dots = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ddraw = ImageDraw.Draw(dots)
    step = 18
    cx, cy = WIDTH / 2, 165.0
    r_dot = max(1, s(0.85))
    for gy in range(14, HEIGHT - 14, step):
        for gx in range(18, WIDTH - 18, step):
            dx = (gx - cx) / 310.0
            dy = (gy - cy) / 195.0
            fade = max(0.0, 1.0 - (dx * dx + dy * dy) * 0.85)
            alpha = int(round(17 * fade))
            if alpha > 2:
                px_x, px_y = s(gx), s(gy)
                ddraw.ellipse(
                    (px_x - r_dot, px_y - r_dot, px_x + r_dot, px_y + r_dot),
                    fill=(42, 62, 98, alpha),
                )
    base = Image.alpha_composite(base, dots)
    return base


def paste_elevated_card(
    canvas: Image.Image,
    box: tuple[float, float, float, float],
    radius: float,
    fill: tuple[int, int, int, int],
    border: tuple[int, int, int, int],
    shadow_alpha: int = 18,
    shadow_blur: float = 14.0,
    shadow_offset_y: float = 5.0,
) -> None:
    """Composite a frosted card with a soft ambient shadow, inner top highlight, and hairline border."""
    x0, y0, x1, y1 = (s(box[0]), s(box[1]), s(box[2]), s(box[3]))
    rad = s(radius)

    # Ambient drop shadow.
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    sy = s(shadow_offset_y)
    sdraw.rounded_rectangle(
        (x0 + s(2), y0 + sy, x1 - s(2), y1 + sy),
        radius=rad,
        fill=(22, 38, 72, shadow_alpha),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=s(shadow_blur)))

    # Tighter contact shadow.
    contact = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    cdraw = ImageDraw.Draw(contact)
    cdraw.rounded_rectangle(
        (x0, y0 + s(1.5), x1, y1 + s(1.5)),
        radius=rad,
        fill=(22, 38, 72, max(6, shadow_alpha // 2)),
    )
    contact = contact.filter(ImageFilter.GaussianBlur(radius=s(3)))

    canvas.alpha_composite(shadow)
    canvas.alpha_composite(contact)

    # Card surface + specular inner rim + outer hairline.
    card = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)
    draw.rounded_rectangle((x0, y0, x1, y1), radius=rad, fill=fill)
    inset = s(1)
    draw.rounded_rectangle(
        (x0 + inset, y0 + inset, x1 - inset, y1 - inset),
        radius=max(1, rad - inset),
        outline=(255, 255, 255, 210),
        width=s(1),
    )
    draw.rounded_rectangle(
        (x0, y0, x1, y1),
        radius=rad,
        outline=border,
        width=max(1, s(1)),
    )
    canvas.alpha_composite(card)


def rounded_rect_perimeter_points(
    x0: float, y0: float, x1: float, y1: float, r: float, samples_per_unit: float = 2.0
) -> list[tuple[float, float]]:
    """Generate evenly spaced points along a rounded-rectangle perimeter for clean dashed strokes."""
    r = min(r, (x1 - x0) / 2.0, (y1 - y0) / 2.0)
    segments: list[tuple[str, tuple[float, ...], float]] = [
        ("line", (x0 + r, y0, x1 - r, y0), (x1 - x0) - 2 * r),
        ("arc", (x1 - r, y0 + r, r, -math.pi / 2, 0.0), 0.5 * math.pi * r),
        ("line", (x1, y0 + r, x1, y1 - r), (y1 - y0) - 2 * r),
        ("arc", (x1 - r, y1 - r, r, 0.0, math.pi / 2), 0.5 * math.pi * r),
        ("line", (x1 - r, y1, x0 + r, y1), (x1 - x0) - 2 * r),
        ("arc", (x0 + r, y1 - r, r, math.pi / 2, math.pi), 0.5 * math.pi * r),
        ("line", (x0, y1 - r, x0, y0 + r), (y1 - y0) - 2 * r),
        ("arc", (x0 + r, y0 + r, r, math.pi, 1.5 * math.pi), 0.5 * math.pi * r),
    ]
    pts: list[tuple[float, float]] = []
    for kind, params, length in segments:
        n = max(2, int(round(length * samples_per_unit)))
        for i in range(n):
            t = i / n
            if kind == "line":
                ax, ay, bx, by = params
                pts.append((ax + (bx - ax) * t, ay + (by - ay) * t))
            else:
                cx, cy, rad, a0, a1 = params
                ang = a0 + (a1 - a0) * t
                pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
    return pts


def draw_dashed_rounded_rect(
    draw: ImageDraw.ImageDraw,
    box: tuple[float, float, float, float],
    radius: float,
    dash_len: float,
    gap_len: float,
    width: float,
    color: tuple[int, int, int, int],
) -> None:
    """Draw a smooth, rounded-cap dashed rounded rectangle."""
    pts = rounded_rect_perimeter_points(*box, radius, samples_per_unit=4.0)
    if not pts:
        return
    total = len(pts)
    # Compute cumulative arc length in logical points.
    dists = [0.0]
    for i in range(1, total + 1):
        p0 = pts[i - 1]
        p1 = pts[i % total]
        dists.append(dists[-1] + math.hypot(p1[0] - p0[0], p1[1] - p0[1]))
    perim = dists[-1]
    cycle = dash_len + gap_len
    n_cycles = max(4, int(round(perim / cycle)))
    cycle = perim / n_cycles
    actual_dash = cycle * (dash_len / (dash_len + gap_len))

    stroke_w = max(2, s(width))
    half_r = stroke_w / 2.0

    idx = 0
    for c in range(n_cycles):
        start_d = c * cycle
        end_d = start_d + actual_dash
        seg_pts: list[tuple[int, int]] = []
        while idx < total and dists[idx] < start_d:
            idx += 1
        j = idx
        while j <= total and dists[j] <= end_d:
            p = pts[j % total]
            seg_pts.append((s(p[0]), s(p[1])))
            j += 1
        if len(seg_pts) >= 2:
            draw.line(seg_pts, fill=color, width=stroke_w, joint="curve")
            for ep in (seg_pts[0], seg_pts[-1]):
                draw.ellipse(
                    (ep[0] - half_r, ep[1] - half_r, ep[0] + half_r, ep[1] + half_r),
                    fill=color,
                )


def draw_icon_zones(canvas: Image.Image) -> None:
    """Left ambient launch aura around Beam.app + right dashed drop target around Applications."""
    ax, ay = APP_POS
    fx, fy = APPS_POS

    # Left: luminous cool-blue halo behind Beam's dark-navy squircle.
    glow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.ellipse(
        (s(ax - 64), s(ay - 64), s(ax + 64), s(ay + 64)),
        fill=(96, 152, 244, 54),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=s(18)))
    canvas.alpha_composite(glow)

    zones = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    zdraw = ImageDraw.Draw(zones)

    # Subtle launch pedestal framing Beam's ~104×104 squircle (stops at y=217, well above Finder label).
    pad_half = 59
    zdraw.rounded_rectangle(
        (s(ax - pad_half), s(ay - pad_half), s(ax + pad_half), s(ay + pad_half)),
        radius=s(28.5),
        fill=(238, 245, 255, 135),
        outline=(53, 98, 166, 36),
        width=max(1, s(1)),
    )

    # Right: tactile dashed drop-zone wide enough to comfortably frame macOS's Applications folder.
    drop_box = (fx - 68, fy - 57, fx + 68, fy + 57)
    zdraw.rounded_rectangle(
        (s(drop_box[0]), s(drop_box[1]), s(drop_box[2]), s(drop_box[3])),
        radius=s(26),
        fill=(232, 242, 254, 155),
    )
    draw_dashed_rounded_rect(
        zdraw,
        drop_box,
        radius=26,
        dash_len=6.5,
        gap_len=5.5,
        width=1.6,
        color=(53, 98, 166, 102),
    )
    canvas.alpha_composite(zones)


def draw_kinetic_connector(canvas: Image.Image, y: float) -> None:
    """Kinetic beam trail: progressive motion dots -> glowing gradient shaft -> crisp rounded arrowhead."""
    # Soft blue bloom under the arrow center.
    bloom = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(bloom)
    bdraw.rounded_rectangle(
        (s(264), s(y - 10), s(396), s(y + 10)),
        radius=s(10),
        fill=(88, 144, 236, 48),
    )
    bloom = bloom.filter(ImageFilter.GaussianBlur(radius=s(9)))
    canvas.alpha_composite(bloom)

    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    # 1. Three progressive launch dots on the left (playful motion cue).
    dots_spec = [
        (260.0, 2.0, 76),
        (271.0, 2.5, 130),
        (283.5, 3.0, 185),
    ]
    for dx, rad, alpha in dots_spec:
        cx, cy, r = s(dx), s(y), s(rad)
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(*ACCENT_BRIGHT, alpha))

    # 2. Gradient beam shaft from x=297 to x=387.
    x_start, x_end = s(297), s(387)
    cy = s(y)
    half_h = max(2, s(2.2))

    grad = Image.new("RGBA", (x_end - x_start, half_h * 2), (0, 0, 0, 0))
    gpx = grad.load()
    assert gpx is not None
    gw, gh = grad.size
    for gx in range(gw):
        t = gx / max(1, gw - 1)
        col = lerp_color(ACCENT_BRIGHT, ACCENT, t)
        alpha = int(round(195 + 60 * t))
        for gy in range(gh):
            gpx[gx, gy] = (*col, alpha)

    # Rounded mask for the shaft capsule.
    mask = Image.new("L", (gw, gh), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle((0, 0, gw - 1, gh - 1), radius=half_h, fill=255)
    layer.paste(grad, (x_start, cy - half_h), mask)

    # 3. Crisp rounded arrowhead.
    tip_x, arm_dx, arm_dy = 390.0, 10.2, 9.0
    tx, ty = s(tip_x), s(y)
    p_top = (s(tip_x - arm_dx), s(y - arm_dy))
    p_bot = (s(tip_x - arm_dx), s(y + arm_dy))
    sw = max(2, s(4.2))
    hr = sw / 2.0
    draw.line([p_top, (tx, ty), p_bot], fill=(*ACCENT, 255), width=sw, joint="curve")
    for pt in (p_top, (tx, ty), p_bot):
        draw.ellipse((pt[0] - hr, pt[1] - hr, pt[0] + hr, pt[1] + hr), fill=(*ACCENT, 255))

    canvas.alpha_composite(layer)


def text_size(
    draw: ImageDraw.ImageDraw, text: str, font: ImageFont.ImageFont
) -> tuple[int, int]:
    bbox = draw.textbbox((0, 0), text, font=font)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


def draw_option_glyph(
    draw: ImageDraw.ImageDraw, cx: float, cy: float, color: tuple[int, int, int, int]
) -> None:
    """Vector macOS Option (⌥) symbol so keycaps render identically even without SF fonts."""
    w = max(2, s(1.25))
    hr = w / 2.0
    pts = [
        (s(cx - 4.4), s(cy - 2.9)),
        (s(cx - 1.3), s(cy - 2.9)),
        (s(cx + 1.8), s(cy + 2.9)),
        (s(cx + 4.5), s(cy + 2.9)),
    ]
    draw.line(pts, fill=color, width=w, joint="curve")
    top_bar = [(s(cx + 0.8), s(cy - 2.9)), (s(cx + 4.5), s(cy - 2.9))]
    draw.line(top_bar, fill=color, width=w)
    for pt in (pts[0], pts[-1], top_bar[0], top_bar[1]):
        draw.ellipse((pt[0] - hr, pt[1] - hr, pt[0] + hr, pt[1] + hr), fill=color)


def draw_header(canvas: Image.Image) -> None:
    """Top drag prompt + tactile [⌥] [Space] shortcut hint."""
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    title_font = load_font(17.5, "semibold", rounded=True)
    sub_font = load_font(11.5, "regular")
    key_font = load_font(10.5, "medium", rounded=True)

    # Main title.
    title = "Drag Beam to Applications"
    tb = draw.textbbox((0, 0), title, font=title_font)
    tw = tb[2] - tb[0]
    draw.text(((s(WIDTH) - tw) / 2 - tb[0], s(16) - tb[1]), title, font=title_font, fill=TEXT)

    # Subtitle with inline tactile macOS keycaps:
    # "Open from Applications, then press  [⌥] [Space]  anytime"
    lead = "Open from Applications, then press "
    tail = " anytime"
    lead_b = draw.textbbox((0, 0), lead, font=sub_font)
    tail_b = draw.textbbox((0, 0), tail, font=sub_font)
    space_lbl = "Space"
    sp_b = draw.textbbox((0, 0), space_lbl, font=key_font)

    lead_w = lead_b[2] - lead_b[0]
    tail_w = tail_b[2] - tail_b[0]
    opt_cap_w = s(20)
    key_gap = s(4)
    pad_around = s(3)
    space_cap_w = (sp_b[2] - sp_b[0]) + s(13)
    cap_h = s(17.5)
    cap_r = s(5)

    total_w = lead_w + pad_around + opt_cap_w + key_gap + space_cap_w + pad_around + tail_w
    cur_x = (s(WIDTH) - total_w) / 2.0
    row_cy = s(50.5)

    # Draw lead text vertically centered on row_cy.
    lead_h = lead_b[3] - lead_b[1]
    draw.text(
        (cur_x - lead_b[0], row_cy - lead_h / 2 - lead_b[1]),
        lead,
        font=sub_font,
        fill=MUTED,
    )
    cur_x += lead_w + pad_around

    def draw_keycap(x: float, w_px: float) -> tuple[float, float, float, float]:
        x0, x1 = int(round(x)), int(round(x + w_px))
        y0, y1 = int(round(row_cy - cap_h / 2)), int(round(row_cy + cap_h / 2))
        # Tactile bottom key ledge.
        draw.rounded_rectangle(
            (x0, y0 + s(1.4), x1, y1 + s(1.4)),
            radius=cap_r,
            fill=(24, 38, 68, 34),
        )
        # Key surface.
        draw.rounded_rectangle(
            (x0, y0, x1, y1),
            radius=cap_r,
            fill=(255, 255, 255, 248),
            outline=(24, 30, 44, 38),
            width=max(1, s(1)),
        )
        return (x0, y0, x1, y1)

    # [⌥] keycap (vector symbol so it never renders a missing glyph).
    kx0, ky0, kx1, ky1 = draw_keycap(cur_x, opt_cap_w)
    draw_option_glyph(
        draw,
        (kx0 + kx1) / (2.0 * SCALE),
        (ky0 + ky1) / (2.0 * SCALE),
        (*TEXT, 225),
    )
    cur_x += opt_cap_w + key_gap

    # [Space] keycap.
    sx0, sy0, sx1, sy1 = draw_keycap(cur_x, space_cap_w)
    sp_w = sp_b[2] - sp_b[0]
    sp_h = sp_b[3] - sp_b[1]
    draw.text(
        ((sx0 + sx1 - sp_w) / 2 - sp_b[0], (sy0 + sy1 - sp_h) / 2 - sp_b[1] - s(0.3)),
        space_lbl,
        font=key_font,
        fill=(*TEXT, 232),
    )
    cur_x += space_cap_w + pad_around

    # Tail text.
    tail_h = tail_b[3] - tail_b[1]
    draw.text(
        (cur_x - tail_b[0], row_cy - tail_h / 2 - tail_b[1]),
        tail,
        font=sub_font,
        fill=MUTED,
    )

    canvas.alpha_composite(layer)


def draw_shield_check_badge(
    draw: ImageDraw.ImageDraw, cx: float, cy: float
) -> None:
    """Clean vector macOS security shield + checkmark badge inside the Gatekeeper tip card."""
    half = 17.0
    draw.rounded_rectangle(
        (s(cx - half), s(cy - half), s(cx + half), s(cy + half)),
        radius=s(10),
        fill=(234, 242, 254, 255),
        outline=(53, 98, 166, 44),
        width=max(1, s(1)),
    )

    # Vector shield silhouette.
    top_y = cy - 9.2
    mid_y = cy - 6.8
    waist_y = cy + 1.8
    bot_y = cy + 9.6
    hw = 7.6

    shield_pts: list[tuple[int, int]] = [
        (s(cx), s(top_y)),
        (s(cx + hw), s(mid_y)),
    ]
    # Smooth lower right curve to tip.
    for i in range(1, 9):
        t = i / 8.0
        px = cx + hw * (1.0 - t * t * 0.88) * (1.0 - 0.15 * t)
        if i == 8:
            px = cx
        py = mid_y + (waist_y - mid_y) * min(1.0, t * 1.35) if t < 0.55 else waist_y + (bot_y - waist_y) * ((t - 0.55) / 0.45)
        # Quadratic Bezier from (cx+hw, mid_y) via (cx+hw*0.95, cy+4.8) to (cx, bot_y):
        bx = (1 - t) ** 2 * (cx + hw) + 2 * (1 - t) * t * (cx + hw * 0.92) + t**2 * cx
        by = (1 - t) ** 2 * mid_y + 2 * (1 - t) * t * (cy + 4.8) + t**2 * bot_y
        shield_pts.append((s(bx), s(by)))
    # Mirror left side back up.
    for i in range(7, -1, -1):
        t = i / 8.0
        bx = (1 - t) ** 2 * (cx - hw) + 2 * (1 - t) * t * (cx - hw * 0.92) + t**2 * cx
        by = (1 - t) ** 2 * mid_y + 2 * (1 - t) * t * (cy + 4.8) + t**2 * bot_y
        shield_pts.append((s(bx), s(by)))

    draw.polygon(shield_pts, fill=(53, 98, 166, 34))
    draw.line(shield_pts + [shield_pts[0]], fill=(*ACCENT, 235), width=max(2, s(1.55)), joint="curve")

    # Crisp checkmark inside shield.
    ck = [
        (s(cx - 3.3), s(cy + 0.1)),
        (s(cx - 0.8), s(cy + 2.7)),
        (s(cx + 3.7), s(cy - 2.3)),
    ]
    cw = max(2, s(1.65))
    cr = cw / 2.0
    draw.line(ck, fill=(*ACCENT, 245), width=cw, joint="curve")
    for pt in ck:
        draw.ellipse((pt[0] - cr, pt[1] - cr, pt[0] + cr, pt[1] + cr), fill=(*ACCENT, 245))


def draw_small_chevron(
    draw: ImageDraw.ImageDraw, cx: float, cy: float, color: tuple[int, int, int, int]
) -> None:
    """Vector breadcrumb chevron (›) — immune to missing font glyphs across platforms."""
    pts = [
        (s(cx - 1.6), s(cy - 3.0)),
        (s(cx + 1.6), s(cy)),
        (s(cx - 1.6), s(cy + 3.0)),
    ]
    w = max(2, s(1.25))
    hr = w / 2.0
    draw.line(pts, fill=color, width=w, joint="curve")
    for pt in (pts[0], pts[1], pts[2]):
        draw.ellipse((pt[0] - hr, pt[1] - hr, pt[0] + hr, pt[1] + hr), fill=color)


def draw_gatekeeper_card(canvas: Image.Image) -> None:
    """Modern structured Gatekeeper guidance card, well clear of Finder's bottom window edge."""
    card_box = (38, 282, WIDTH - 38, 366)
    paste_elevated_card(
        canvas,
        card_box,
        radius=14,
        fill=(*PANEL, 232),
        border=(24, 32, 50, 22),
        shadow_alpha=15,
        shadow_blur=11.0,
        shadow_offset_y=3.5,
    )

    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    # Left icon badge centered vertically in card (282..366 -> cy=324).
    draw_shield_check_badge(draw, 71.0, 324.0)

    lead_font = load_font(11.5, "semibold")
    body_font = load_font(11.3, "regular")
    chip_font = load_font(10.5, "medium")
    chip_bold_font = load_font(10.5, "semibold")
    foot_font = load_font(10.4, "regular")

    left_x = s(102)

    # Row 1: Bold question + calm explanation.
    lead_txt = "First launch blocked by macOS?"
    sub_txt = "  Builds aren’t notarized yet (ad-hoc signed)."
    lb = draw.textbbox((0, 0), lead_txt, font=lead_font)
    sb = draw.textbbox((0, 0), sub_txt, font=body_font)
    row1_y = s(293)
    draw.text((left_x - lb[0], row1_y - lb[1]), lead_txt, font=lead_font, fill=TEXT)
    draw.text(
        (left_x + (lb[2] - lb[0]) - sb[0], row1_y - sb[1] + s(0.2)),
        sub_txt,
        font=body_font,
        fill=MUTED,
    )

    # Row 2: Scannable step chips with vector chevrons.
    steps: list[tuple[str, str]] = [
        ("System Settings", "neutral"),
        ("Privacy & Security", "neutral"),
        ("scroll down", "plain"),
        ("Open Anyway", "accent"),
    ]
    chip_cy = 325.0
    chip_h = s(18.5)
    cur_x = float(left_x)

    for i, (label, style) in enumerate(steps):
        if style == "accent":
            fnt = chip_bold_font
        elif style == "plain":
            fnt = foot_font
        else:
            fnt = chip_font
        bb = draw.textbbox((0, 0), label, font=fnt)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]

        if style == "plain":
            pad_plain = s(2.0)
            draw.text(
                (cur_x + pad_plain - bb[0], s(chip_cy) - th / 2 - bb[1]),
                label,
                font=fnt,
                fill=SUBTLE,
            )
            cur_x += tw + pad_plain * 2
        else:
            pad_x = s(7.5)
            cw = tw + pad_x * 2
            x0 = int(round(cur_x))
            x1 = int(round(cur_x + cw))
            y0 = int(round(s(chip_cy) - chip_h / 2))
            y1 = int(round(s(chip_cy) + chip_h / 2))
            if style == "accent":
                fill_c = (227, 238, 254, 255)
                out_c = (53, 98, 166, 72)
                txt_c = ACCENT_DEEP
            else:
                fill_c = (241, 244, 249, 255)
                out_c = (24, 30, 44, 24)
                txt_c = (38, 42, 52)
            draw.rounded_rectangle(
                (x0, y0, x1, y1),
                radius=s(5.5),
                fill=fill_c,
                outline=out_c,
                width=max(1, s(1)),
            )
            draw.text(
                ((x0 + x1 - tw) / 2 - bb[0], (y0 + y1 - th) / 2 - bb[1]),
                label,
                font=fnt,
                fill=txt_c,
            )
            cur_x += cw

        if i < len(steps) - 1:
            chev_cx = (cur_x / SCALE) + 7.5
            draw_small_chevron(draw, chev_cx, chip_cy + 0.2, (124, 132, 146, 220))
            cur_x += s(15.0)

    # Row 3: Concise single-line action order reminder.
    foot_txt = "Try opening Beam once from Applications so the prompt appears, then click Open Anyway."
    fb = draw.textbbox((0, 0), foot_txt, font=foot_font)
    draw.text((left_x - fb[0], s(344) - fb[1]), foot_txt, font=foot_font, fill=SUBTLE)

    canvas.alpha_composite(layer)


def set_dpi(path: Path, dpi: int) -> None:
    """Embed pHYs so Finder treats pixel size as retina points when needed."""
    img = Image.open(path)
    img.save(path, format="PNG", optimize=True, dpi=(dpi, dpi))


def write_tiff(one_x: Path, two_x: Path, out: Path) -> None:
    tiffutil = shutil.which("tiffutil")
    if not tiffutil:
        print(
            "tiffutil not found — skipped multi-resolution TIFF (install Xcode CLT on macOS)."
        )
        return
    # tiffutil picks @2x from the filename for Apple hiDPI guidelines.
    subprocess.run(
        [tiffutil, "-cathidpicheck", str(one_x), str(two_x), "-out", str(out)],
        check=True,
    )
    print(f"Wrote {out}")


def main() -> None:
    canvas = make_backdrop()

    # Header prompt + shortcut keycaps.
    draw_header(canvas)

    # Elevated install stage card framing Beam.app -> Applications + their Finder labels.
    stage_box = (38, 74, WIDTH - 38, 268)
    paste_elevated_card(
        canvas,
        stage_box,
        radius=20,
        fill=(*PANEL, 208),
        border=(24, 32, 50, 20),
        shadow_alpha=18,
        shadow_blur=14.0,
        shadow_offset_y=5.0,
    )
    draw_icon_zones(canvas)
    draw_kinetic_connector(canvas, APP_POS[1])

    # Bottom Gatekeeper callout card (ends at y=366, leaving ~38pt visible margin in Finder).
    draw_gatekeeper_card(canvas)

    composed = canvas.convert("RGB")
    two_x = composed.resize((WIDTH * 2, HEIGHT * 2), Image.Resampling.LANCZOS)
    two_x.save(OUT_2X, format="PNG", optimize=True, dpi=(144, 144))
    set_dpi(OUT_2X, 144)
    print(f"Wrote {OUT_2X} ({WIDTH * 2}x{HEIGHT * 2} @ 144 DPI)")

    one_x = composed.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    one_x.save(OUT_1X, format="PNG", optimize=True, dpi=(72, 72))
    set_dpi(OUT_1X, 72)
    print(f"Wrote {OUT_1X} ({WIDTH}x{HEIGHT} @ 72 DPI)")

    write_tiff(OUT_1X, OUT_2X, OUT_TIFF)


if __name__ == "__main__":
    main()
