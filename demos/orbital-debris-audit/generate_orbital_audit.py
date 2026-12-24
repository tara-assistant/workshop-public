#!/usr/bin/env python3
"""Build a four-page, vector-first illustrative orbital telemetry audit PDF.

The included object catalogue and probability series are deterministic synthetic
examples. They are not observations and must not be used for operational decisions.

Dependencies: reportlab, qrcode, pypdf
Usage: python generate_orbital_audit.py [--output PATH]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import statistics
from datetime import date
from pathlib import Path
from typing import Iterable

import qrcode
from qrcode.constants import ERROR_CORRECT_M
from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph
from pypdf import PdfReader

# ----------------------------- visual system -----------------------------
W, H = A4
M = 42
CONTENT_W = W - 2 * M
TOTAL_PAGES = 4

C = {
    "navy": HexColor("#10283E"),
    "navy2": HexColor("#173A55"),
    "ink": HexColor("#1A2C3B"),
    "text": HexColor("#263949"),
    "muted": HexColor("#657789"),
    "muted_light": HexColor("#A9B8C7"),
    "paper": HexColor("#F4F7FA"),
    "white": HexColor("#FFFFFF"),
    "rule": HexColor("#D9E1E8"),
    "rule_dark": HexColor("#35536A"),
    "teal": HexColor("#11A69A"),
    "cyan": HexColor("#5CC8D4"),
    "pale_teal": HexColor("#DDF3F0"),
    "green": HexColor("#347D69"),
    "green_bg": HexColor("#E4F1EC"),
    "amber": HexColor("#B97819"),
    "amber_bg": HexColor("#FFF0D5"),
    "red": HexColor("#B94D55"),
    "red_bg": HexColor("#F9E4E5"),
    "blue": HexColor("#547DA6"),
    "blue_bg": HexColor("#E8EFF7"),
    "violet": HexColor("#7866A5"),
    "violet_bg": HexColor("#EEEAF7"),
}

FONT = "AuditSans"
FONT_B = "AuditSans-Bold"
FONT_I = "AuditSans-Italic"
FONT_SUPER = "AuditSans-Superscript"


def _font_path(candidates: Iterable[str]) -> str | None:
    for path in candidates:
        if Path(path).is_file():
            return path
    return None


def register_fonts() -> None:
    win = Path("C:/Windows/Fonts")
    candidates = {
        FONT: [str(win / "arial.ttf"), "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"],
        FONT_B: [str(win / "arialbd.ttf"), "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf"],
        FONT_I: [str(win / "ariali.ttf"), "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Italic.ttf"],
    }
    for name, options in candidates.items():
        path = _font_path(options)
        if path is None:
            raise RuntimeError(f"Could not locate a TrueType font for {name}; tried {options}")
        pdfmetrics.registerFont(TTFont(name, path))
    notation_path = _font_path([
        str(win / "ARIALUNI.ttf"),
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    ])
    if notation_path is None:
        raise RuntimeError("Could not locate a font with superscript minus support")
    pdfmetrics.registerFont(TTFont(FONT_SUPER, notation_path))
    pdfmetrics.registerFontFamily(FONT, normal=FONT, bold=FONT_B, italic=FONT_I, boldItalic=FONT_B)


register_fonts()

P_SMALL = ParagraphStyle("small", fontName=FONT, fontSize=8.3, leading=11.8, textColor=C["text"], alignment=TA_LEFT, spaceAfter=0)
P_BODY = ParagraphStyle("body", fontName=FONT, fontSize=9.0, leading=13.0, textColor=C["text"], alignment=TA_LEFT, spaceAfter=0)
P_TINY = ParagraphStyle("tiny", fontName=FONT, fontSize=7.3, leading=10.0, textColor=C["muted"], alignment=TA_LEFT, spaceAfter=0)
P_WHITE = ParagraphStyle("white", fontName=FONT, fontSize=9.1, leading=13.0, textColor=C["white"], alignment=TA_LEFT, spaceAfter=0)


def paragraph(c: canvas.Canvas, text: str, x: float, top: float, width: float,
              style: ParagraphStyle = P_BODY, max_height: float | None = None) -> float:
    """Draw a fixed-width paragraph from its top edge; return its rendered height."""
    text = text.replace("⁻⁵", f'<font name="{FONT_SUPER}">⁻⁵</font>')
    p = Paragraph(text, style)
    _, h = p.wrap(width, 1000)
    if max_height is not None and h > max_height + 0.01:
        raise ValueError(f"Text block overflow ({h:.1f}pt > {max_height:.1f}pt): {text[:90]}")
    p.drawOn(c, x, top - h)
    return h


def txt(c: canvas.Canvas, x: float, y: float, value: str, size: float = 9,
        color: colors.Color | None = None, font: str = FONT, align: str = "left") -> None:
    c.setFillColor(color or C["text"])
    if "⁻⁵" in value:
        runs = []
        parts = value.split("⁻⁵")
        for i, part in enumerate(parts):
            if part:
                runs.append((part, font))
            if i < len(parts) - 1:
                runs.append(("⁻⁵", FONT_SUPER))
        width = sum(pdfmetrics.stringWidth(text, run_font, size) for text, run_font in runs)
        box_width = width + 0.1
        start_x = x - box_width if align == "right" else x - box_width / 2 if align == "center" else x
        markup = value.replace("⁻⁵", f'<font name="{FONT_SUPER}">⁻⁵</font>')
        style = ParagraphStyle("inline-notation", fontName=font, fontSize=size, leading=size,
                               textColor=color or C["text"])
        p = Paragraph(markup, style)
        p.wrapOn(c, box_width, size)
        p.drawOn(c, start_x, y)
        return
    else:
        c.setFont(font, size)
        if align == "right":
            c.drawRightString(x, y, value)
        elif align == "center":
            c.drawCentredString(x, y, value)
        else:
            c.drawString(x, y, value)


def line(c: canvas.Canvas, x1: float, y1: float, x2: float, y2: float,
         color: colors.Color | None = None, width: float = 0.7) -> None:
    c.setStrokeColor(color or C["rule"])
    c.setLineWidth(width)
    c.line(x1, y1, x2, y2)


def round_rect(c: canvas.Canvas, x: float, y: float, w: float, h: float,
               fill: colors.Color, stroke: colors.Color | None = None,
               radius: float = 8, sw: float = 0.7) -> None:
    c.setFillColor(fill)
    if stroke:
        c.setStrokeColor(stroke)
        c.setLineWidth(sw)
    else:
        c.setStrokeColor(fill)
    c.roundRect(x, y, w, h, radius, fill=1, stroke=1 if stroke else 0)


def pill(c: canvas.Canvas, x: float, y: float, label: str,
         fill: colors.Color, ink: colors.Color, size: float = 6.4,
         pad_x: float = 8, h: float = 17) -> float:
    c.setFont(FONT_B, size)
    w = pdfmetrics.stringWidth(label, FONT_B, size) + 2 * pad_x
    round_rect(c, x, y, w, h, fill, radius=h / 2)
    txt(c, x + w / 2, y + (h - size) / 2 + 1.1, label, size, ink, FONT_B, "center")
    return w


def panel(c: canvas.Canvas, x: float, y: float, w: float, h: float,
          fill: colors.Color | None = None) -> None:
    round_rect(c, x, y, w, h, fill or C["white"], C["rule"], 9, 0.65)


def section_tag(c: canvas.Canvas, x: float, y: float, value: str, color: colors.Color | None = None) -> None:
    txt(c, x, y, value.upper(), 7.2, color or C["teal"], FONT_B)


def page_header(c: canvas.Canvas, page_no: int, inverse: bool = False) -> None:
    ink = C["white"] if inverse else C["navy"]
    muted = HexColor("#C1D2DF") if inverse else C["muted"]
    c.saveState()
    # Compact orbit mark: three vector rings and one satellite point.
    c.setStrokeColor(C["cyan"] if inverse else C["teal"])
    c.setLineWidth(0.75)
    c.circle(M + 6, 813, 5.8, stroke=1, fill=0)
    c.ellipse(M + 0.5, 810, M + 11.5, 816, stroke=1, fill=0)
    c.circle(M + 10, 816, 1.4, stroke=0, fill=1)
    txt(c, M + 20, 810, "ORBITAL SYSTEMS  /  TECHNICAL AUDIT", 7.4, ink, FONT_B)
    txt(c, W - M, 810, "Q4 2026  ·  SYNTHETIC EXAMPLE", 7.0, muted, FONT_B, "right")
    if not inverse:
        line(c, M, 797, W - M, 797, C["rule"], 0.65)
    c.restoreState()


def page_footer(c: canvas.Canvas, page_no: int, inverse: bool = False) -> None:
    ink = HexColor("#CAD8E2") if inverse else C["muted"]
    rule = C["rule_dark"] if inverse else C["rule"]
    line(c, M, 45, W - M, 45, rule, 0.65)
    txt(c, M, 29, "ILLUSTRATIVE SYNTHETIC DATA  ·  NOT FOR OPERATIONAL USE", 6.7, ink, FONT_B)
    txt(c, W - M, 29, f"PAGE {page_no} OF {TOTAL_PAGES}", 7.0, ink, FONT_B, "right")


# ------------------------------ sample data -----------------------------
def make_objects() -> list[dict]:
    rng = random.Random(2046)
    data = []
    for i in range(1, 37):
        altitude = round(425 + ((i * 83) % 815) + rng.uniform(-22, 22), 1)
        inclination = round(17 + ((i * 19) % 78) + rng.uniform(-3.5, 3.5), 1)
        drift = round(rng.uniform(-0.14, 0.14), 2)
        age = rng.randint(2, 19)
        pc = round(rng.uniform(0.35, 3.6), 2)  # in units of 1e-5
        # Fixed, disclosed synthetic edge cases exercise each status gate.
        if i in (5, 16, 29):
            age = {5: 43, 16: 67, 29: 54}[i]
        if i in (8, 24):
            drift = {8: 0.24, 24: -0.31}[i]
        if i in (11, 27, 34):
            pc = {11: 5.8, 27: 12.4, 34: 4.7}[i]
        if i == 21:
            drift, age, pc = 0.56, 151, 16.8
        if i == 32:
            pc = 10.6
        if i == 35:
            age = 124
        status = classify(age, drift, pc)
        orbit_band = "POLAR" if inclination >= 70 else ("MID" if inclination >= 45 else "LOW")
        data.append({
            "id": f"ORB-{i:04d}", "alt": altitude, "inc": inclination,
            "drift": drift, "age": age, "pc": pc, "status": status,
            "band": orbit_band,
        })
    return data


def classify(age: int, drift: float, pc: float) -> str:
    if pc >= 10.0 or age >= 120 or abs(drift) >= 0.50:
        return "ELEVATED"
    if pc >= 4.0 or age > 30 or abs(drift) >= 0.20:
        return "WATCH"
    return "NOMINAL"


OBJECTS = make_objects()
STATUS_ORDER = {"ELEVATED": 0, "WATCH": 1, "NOMINAL": 2}
TABLE_ROWS = sorted(OBJECTS, key=lambda o: (STATUS_ORDER[o["status"]], o["id"]))[:16]
PC_TREND = [4.9, 4.5, 4.6, 4.1, 4.25, 3.8, 3.7, 3.45, 3.55, 3.05, 2.8, 2.6]


def linear_fit(values: list[float]) -> tuple[float, float]:
    xs = list(range(1, len(values) + 1))
    xm, ym = statistics.mean(xs), statistics.mean(values)
    slope = sum((x - xm) * (y - ym) for x, y in zip(xs, values)) / sum((x - xm) ** 2 for x in xs)
    return slope, ym - slope * xm


def summary_metrics() -> dict:
    fresh = sum(o["age"] <= 15 for o in OBJECTS)
    pcs = [o["pc"] for o in OBJECTS]
    elevated = sum(o["status"] == "ELEVATED" for o in OBJECTS)
    return {
        "count": len(OBJECTS), "fresh": fresh,
        "fresh_pct": round(100 * fresh / len(OBJECTS)),
        "median_pc": statistics.median(pcs),
        "elevated": elevated,
        "alt_min": min(o["alt"] for o in OBJECTS),
        "alt_max": max(o["alt"] for o in OBJECTS),
        "inc_min": min(o["inc"] for o in OBJECTS),
        "inc_max": max(o["inc"] for o in OBJECTS),
        "oldest": max(o["age"] for o in OBJECTS),
        "nominal": sum(o["status"] == "NOMINAL" for o in OBJECTS),
        "watch": sum(o["status"] == "WATCH" for o in OBJECTS),
    }


METRICS = summary_metrics()

# --------------------------------- page 1 --------------------------------
def draw_hero(c: canvas.Canvas) -> None:
    c.setFillColor(C["paper"])
    c.rect(0, 0, W, H, fill=1, stroke=0)
    # Deep editorial cover band.
    c.setFillColor(C["navy"])
    c.rect(0, 522, W, H - 522, fill=1, stroke=0)
    # Quiet orbital geometry, kept to the far-right title gutter.
    c.saveState()
    c.setStrokeColor(HexColor("#2B4B63"))
    c.setLineWidth(0.8)
    c.circle(W - 59, 676, 92, stroke=1, fill=0)
    c.circle(W - 59, 676, 69, stroke=1, fill=0)
    c.ellipse(W - 146, 631, W - 4, 721, stroke=1, fill=0)
    c.setFillColor(C["cyan"])
    c.circle(W - 38, 712, 3.2, stroke=0, fill=1)
    c.setFillColor(C["teal"])
    c.circle(W - 142, 654, 2.2, stroke=0, fill=1)
    c.restoreState()
    page_header(c, 1, inverse=True)

    section_tag(c, M, 755, "Technical audit  /  Q4 2026", C["cyan"])
    txt(c, M, 710, "Q4 ORBITAL DEBRIS &", 25.6, C["white"], FONT_B)
    txt(c, M, 675, "SATELLITE TELEMETRY", 25.6, C["white"], FONT_B)
    txt(c, M, 640, "ANALYSIS", 25.6, C["white"], FONT_B)
    paragraph(c,
        "A synthetic-data review of orbit geometry, telemetry freshness, and conjunction-risk signals across a 36-object sample.",
        M, 605, 430, P_WHITE, 34)
    pill(c, M, 532, "ILLUSTRATIVE  ·  NOT OPERATIONAL", C["navy2"], C["cyan"], 6.7, 10, 18)


def draw_kpis(c: canvas.Canvas) -> None:
    y, h, gap = 450, 58, 8
    w = (CONTENT_W - 3 * gap) / 4
    values = [
        (str(METRICS["count"]), "OBJECTS IN SAMPLE", C["navy"]),
        (f"{METRICS['fresh_pct']}%", "PACKETS ≤ 15 MIN", C["teal"]),
        (f"{METRICS['median_pc']:.1f} × 10⁻⁵", "MEDIAN Pc ESTIMATE", C["blue"]),
        (str(METRICS["elevated"]), "ELEVATED FLAGS", C["red"]),
    ]
    for i, (value, label, accent) in enumerate(values):
        x = M + i * (w + gap)
        panel(c, x, y, w, h)
        c.setFillColor(accent)
        c.roundRect(x, y + 11, 3, h - 22, 1.5, fill=1, stroke=0)
        size = 17 if i != 2 else 13.2
        txt(c, x + 14, y + 31, value, size, C["ink"], FONT_B)
        txt(c, x + 14, y + 14, label, 6.1, C["muted"], FONT_B)


def draw_brief_card(c: canvas.Canvas, x: float, y: float, w: float, h: float,
                    title: str, items: list[tuple[str, str]], accent: colors.Color,
                    last_item_gap: float = 0) -> None:
    panel(c, x, y, w, h)
    txt(c, x + 16, y + h - 24, title, 9.2, C["navy"], FONT_B)
    c.setFillColor(accent)
    c.roundRect(x + 16, y + h - 36, 30, 2.2, 1.1, fill=1, stroke=0)
    top = y + h - 53
    block_h = 71
    for idx, (label, body) in enumerate(items):
        yy = top - idx * block_h - (last_item_gap if idx == len(items) - 1 else 0)
        txt(c, x + 16, yy, label.upper(), 6.5, accent, FONT_B)
        bh = paragraph(c, body, x + 16, yy - 9, w - 32, P_SMALL, 49)
        if idx < len(items) - 1:
            divider_y = yy - 9 - bh - 7
            line(c, x + 16, divider_y, x + w - 16, divider_y, C["rule"], 0.5)


def page1(c: canvas.Canvas) -> None:
    draw_hero(c)
    draw_kpis(c)
    section_tag(c, M, 420, "01  /  Executive brief")
    txt(c, M, 397, "Decision context, scope & limits", 16.5, C["navy"], FONT_B)
    gap, w = 15, (CONTENT_W - 15) / 2
    x1, x2, y, h = M, M + w + gap, 82, 296
    left_items = [
        ("Scope", f"Deterministic synthetic sample of {METRICS['count']} LEO objects. The review compares altitude and inclination with daily altitude delta, packet age, and a sample Pc-like field."),
        ("Method", "A fixed-seed catalogue supports repeatable layout and status-gate checks. The trend chart uses 12 synthetic weekly median-Pc values with a descriptive least-squares fit."),
        ("Evidence boundary", "No live catalog, ephemerides, covariance, conjunction data messages, or telemetry feed was supplied. Values are constructed examples, not observations."),
    ]
    right_items = [
        ("Telemetry", f"{METRICS['fresh']} of {METRICS['count']} records are at most 15 minutes old in the sample ({METRICS['fresh_pct']}%). The oldest sample packet is {METRICS['oldest']} minutes old."),
        ("Risk signal", f"The synthetic weekly median falls from {PC_TREND[0]:.1f} to {PC_TREND[-1]:.1f} × 10⁻⁵. It is illustrative, not a forecast or conjunction assessment."),
        ("Use limitation", "Use this report to review a reporting and QA workflow only. Do not use it for flight dynamics, conjunction response, safety decisions, or investment decisions."),
    ]
    draw_brief_card(c, x1, y, w, h, "SCOPE & METHOD", left_items, C["teal"], last_item_gap=8)
    draw_brief_card(c, x2, y, w, h, "WHAT THE SAMPLE SAYS", right_items, C["blue"])
    page_footer(c, 1, inverse=False)

# --------------------------------- page 2 --------------------------------
def draw_chart_panel(c: canvas.Canvas, x: float, y: float, w: float, h: float, kind: str) -> None:
    panel(c, x, y, w, h)
    if kind == "scatter":
        title, subtitle = "Orbital altitude scatter", "Sample objects · grouped by inclination band"
    else:
        title, subtitle = "Collision-probability trend", "Weekly median pairwise Pc · illustrative series"
    txt(c, x + 14, y + h - 23, title, 9.4, C["navy"], FONT_B)
    txt(c, x + 14, y + h - 38, subtitle, 6.5, C["muted"], FONT)

    px, py, pw, ph = x + 42, y + 88, w - 55, 132
    # Plot field and grid.
    c.setFillColor(HexColor("#FBFCFD"))
    c.rect(px, py, pw, ph, fill=1, stroke=0)
    c.setStrokeColor(C["rule"])
    c.setLineWidth(0.45)
    if kind == "scatter":
        x_ticks = [400, 600, 800, 1000, 1200]
        y_ticks = [20, 40, 60, 80, 100]
        x_min, x_max, y_min, y_max = 350, 1300, 10, 100
        for val in x_ticks:
            xx = px + (val - x_min) / (x_max - x_min) * pw
            c.line(xx, py, xx, py + ph)
            txt(c, xx, py - 12, str(val), 5.9, C["muted"], FONT, "center")
        for val in y_ticks:
            yy = py + (val - y_min) / (y_max - y_min) * ph
            c.line(px, yy, px + pw, yy)
            txt(c, px - 6, yy - 2, str(val), 5.8, C["muted"], FONT, "right")
        # Explicitly vector scatter marks.
        point_colors = {"LOW": C["teal"], "MID": C["blue"], "POLAR": C["violet"]}
        for obj in OBJECTS:
            xx = px + (obj["alt"] - x_min) / (x_max - x_min) * pw
            yy = py + (obj["inc"] - y_min) / (y_max - y_min) * ph
            c.setFillColor(point_colors[obj["band"]])
            c.setStrokeColor(C["white"])
            c.setLineWidth(0.65)
            c.circle(xx, yy, 2.7, stroke=1, fill=1)
        txt(c, px + pw / 2, py - 25, "Altitude (km)", 6.2, C["muted"], FONT, "center")
        c.saveState()
        c.translate(x + 14, py + ph / 2)
        c.rotate(90)
        txt(c, 0, 0, "Inclination (°)", 6.2, C["muted"], FONT, "center")
        c.restoreState()
        legend_y = y + 40
        items = [("LOW", C["teal"]), ("MID", C["blue"]), ("POLAR", C["violet"])]
        start = x + 47
        for label, col in items:
            c.setFillColor(col)
            c.circle(start, legend_y + 2, 2.4, fill=1, stroke=0)
            txt(c, start + 6, legend_y, label, 5.9, C["muted"], FONT_B)
            start += 54
        txt(c, x + 14, y + 24, "n = 36 synthetic objects · altitude vs inclination", 6.1, C["muted"], FONT_I)
    else:
        x_min, x_max, y_min, y_max = 1, 12, 0, 6
        x_ticks = [1, 3, 5, 7, 9, 12]
        y_ticks = [0, 2, 4, 6]
        for val in x_ticks:
            xx = px + (val - x_min) / (x_max - x_min) * pw
            c.line(xx, py, xx, py + ph)
            txt(c, xx, py - 12, f"{val:02d}", 5.9, C["muted"], FONT, "center")
        for val in y_ticks:
            yy = py + (val - y_min) / (y_max - y_min) * ph
            c.line(px, yy, px + pw, yy)
            txt(c, px - 6, yy - 2, str(val), 5.8, C["muted"], FONT, "right")
        xs = list(range(1, len(PC_TREND) + 1))
        slope, intercept = linear_fit(PC_TREND)
        c.setStrokeColor(C["teal"])
        c.setLineWidth(1.55)
        for i in range(len(xs) - 1):
            x1 = px + (xs[i] - x_min) / (x_max - x_min) * pw
            x2 = px + (xs[i + 1] - x_min) / (x_max - x_min) * pw
            y1 = py + (PC_TREND[i] - y_min) / (y_max - y_min) * ph
            y2 = py + (PC_TREND[i + 1] - y_min) / (y_max - y_min) * ph
            c.line(x1, y1, x2, y2)
        c.saveState()
        c.setStrokeColor(C["amber"])
        c.setLineWidth(1.1)
        c.setDash(3, 2)
        c.line(px, py + (slope * 1 + intercept - y_min) / (y_max - y_min) * ph,
               px + pw, py + (slope * 12 + intercept - y_min) / (y_max - y_min) * ph)
        c.restoreState()
        for week, val in zip(xs, PC_TREND):
            xx = px + (week - x_min) / (x_max - x_min) * pw
            yy = py + (val - y_min) / (y_max - y_min) * ph
            c.setFillColor(C["navy"])
            c.setStrokeColor(C["white"])
            c.setLineWidth(0.65)
            c.circle(xx, yy, 2.5, fill=1, stroke=1)
        txt(c, px + pw / 2, py - 25, "Review week", 6.2, C["muted"], FONT, "center")
        c.saveState()
        c.translate(x + 14, py + ph / 2)
        c.rotate(90)
        txt(c, 0, 0, "Median Pc (×10⁻⁵)", 6.0, C["muted"], FONT, "center")
        c.restoreState()
        legend_y = y + 40
        c.setStrokeColor(C["teal"])
        c.setLineWidth(1.4)
        c.line(x + 24, legend_y + 2, x + 43, legend_y + 2)
        txt(c, x + 47, legend_y, "WEEKLY", 6.5, C["muted"], FONT_B)
        c.saveState()
        c.setStrokeColor(C["amber"])
        c.setLineWidth(1.0)
        c.setDash(3, 2)
        c.line(x + 132, legend_y + 2, x + 151, legend_y + 2)
        c.restoreState()
        txt(c, x + 155, legend_y, "LINEAR FIT", 6.5, C["muted"], FONT_B)
        txt(c, x + 14, y + 24, "Synthetic weekly medians · not conjunction probabilities", 6.0, C["muted"], FONT_I)


def draw_analysis_card(c: canvas.Canvas, x: float, y: float, w: float, h: float,
                       number: str, title: str, lead: str, body: str,
                       accent: colors.Color) -> None:
    panel(c, x, y, w, h)
    c.setFillColor(accent)
    c.circle(x + 24, y + h - 25, 10, fill=1, stroke=0)
    txt(c, x + 24, y + h - 27.6, number, 7, C["white"], FONT_B, "center")
    txt(c, x + 42, y + h - 28, title, 8.4, C["navy"], FONT_B)
    line(c, x + 16, y + h - 43, x + w - 16, y + h - 43, C["rule"], 0.55)
    txt(c, x + 16, y + h - 62, lead.upper(), 6.3, accent, FONT_B)
    paragraph(c, body, x + 16, y + h - 71, w - 32, P_SMALL, 81)
    line(c, x + 16, y + h - 165, x + w - 16, y + h - 165, C["rule"], 0.55)
    txt(c, x + 16, y + h - 183, "AUDIT NOTE", 6.3, C["muted"], FONT_B)
    note = ("Altitude and inclination describe the sampled geometry; they do not establish a close approach. "
            "Screen state vectors with covariance and time-tagged conjunction messages before action.") if number == "01" else (
            "The plotted signal is synthetic and deliberately descriptive. Validate probability units, screening horizon, "
            "covariance quality, and decision thresholds against the operating system of record.")
    paragraph(c, note, x + 16, y + h - 192, w - 32, P_TINY, 55)


def page2(c: canvas.Canvas) -> None:
    c.setFillColor(C["paper"])
    c.rect(0, 0, W, H, fill=1, stroke=0)
    page_header(c, 2)
    section_tag(c, M, 771, "02  /  Orbital geometry + conjunction signal")
    txt(c, M, 744, "Geometry and risk signals", 21, C["navy"], FONT_B)
    txt(c, M, 724, "Vector plots from the fixed-seed demonstration dataset; values are intentionally non-operational.", 8.1, C["muted"], FONT)
    gap = 14
    cw = (CONTENT_W - gap) / 2
    chart_y, chart_h = 425, 282
    draw_chart_panel(c, M, chart_y, cw, chart_h, "scatter")
    draw_chart_panel(c, M + cw + gap, chart_y, cw, chart_h, "trend")
    section_tag(c, M, 401, "Analytical breakdown")
    txt(c, M, 379, "What the graphics do and do not support", 14, C["navy"], FONT_B)
    gap = 14
    aw = (CONTENT_W - gap) / 2
    ay, ah = 100, 258
    mm = METRICS
    draw_analysis_card(
        c, M, ay, aw, ah, "01", "Orbital distribution", "Altitude envelope",
        f"The {METRICS['count']}-object sample spans {mm['alt_min']:.0f} to {mm['alt_max']:.0f} km in altitude and {mm['inc_min']:.0f}° to {mm['inc_max']:.0f}° in inclination. The point colours separate low-, mid-, and high-inclination groups for quick visual triage.", C["teal"])
    decline = (PC_TREND[0] - PC_TREND[-1]) / PC_TREND[0] * 100
    draw_analysis_card(
        c, M + aw + gap, ay, aw, ah, "02", "Conjunction-risk signal", "Synthetic trend",
        f"The weekly sample median moves from {PC_TREND[0]:.1f} to {PC_TREND[-1]:.1f} × 10⁻⁵ (−{decline:.0f}%). The fitted line summarizes the supplied example series only; it is not a probability forecast or a measured risk reduction.", C["blue"])
    page_footer(c, 2)

# --------------------------------- page 3 --------------------------------
STATUS_STYLE = {
    "NOMINAL": (C["green_bg"], C["green"]),
    "WATCH": (C["amber_bg"], C["amber"]),
    "ELEVATED": (C["red_bg"], C["red"]),
}


def page3(c: canvas.Canvas) -> None:
    c.setFillColor(C["paper"])
    c.rect(0, 0, W, H, fill=1, stroke=0)
    page_header(c, 3)
    section_tag(c, M, 771, "03  /  Telemetry ledger")
    txt(c, M, 744, "Telemetry sample ledger", 21, C["navy"], FONT_B)
    txt(c, M, 724, "16 representative records of 36 · sorted by status severity, then identifier · gates are defined below.", 8.0, C["muted"], FONT)
    pill(c, M, 686, "FIXED-SEED SAMPLE", C["blue_bg"], C["blue"], 6.1, 8, 16)
    txt(c, W - M, 691, "Pc is displayed in units of 10⁻⁵", 7.1, C["muted"], FONT_I, "right")

    x0, top = M, 667
    widths = [83, 56, 58, 78, 64, 82, CONTENT_W - (83 + 56 + 58 + 78 + 64 + 82)]
    assert abs(sum(widths) - CONTENT_W) < 0.01
    header_h, row_h = 31, 23.4
    x = x0
    c.setFillColor(C["navy"])
    c.roundRect(x0, top - header_h, CONTENT_W, header_h, 5, fill=1, stroke=0)
    headers = ["OBJECT ID", "ALT (KM)", "INC (°)", "ΔALT (KM/D)", "AGE (MIN)", "Pc × 10⁻⁵", "STATUS"]
    for i, (head, cw) in enumerate(zip(headers, widths)):
        if i == 0 or i == 6:
            txt(c, x + 9, top - 19.5, head, 6.0, C["white"], FONT_B)
        else:
            txt(c, x + cw - 8, top - 19.5, head, 5.9, C["white"], FONT_B, "right")
        x += cw

    body_top = top - header_h
    for idx, obj in enumerate(TABLE_ROWS):
        y_top = body_top - idx * row_h
        y = y_top - row_h
        c.setFillColor(C["white"] if idx % 2 == 0 else HexColor("#F0F4F7"))
        c.rect(x0, y, CONTENT_W, row_h, fill=1, stroke=0)
        line(c, x0, y, x0 + CONTENT_W, y, C["rule"], 0.38)
        fields = [
            (obj["id"], "left"),
            (f"{obj['alt']:.1f}", "right"),
            (f"{obj['inc']:.1f}", "right"),
            (f"{obj['drift']:+.2f}", "right"),
            (str(obj["age"]), "right"),
            (f"{obj['pc']:.2f}", "right"),
        ]
        xx = x0
        for col, (value, alignment) in enumerate(fields):
            if alignment == "left":
                txt(c, xx + 9, y + 8.0, value, 7.0, C["navy"], FONT_B)
            else:
                txt(c, xx + widths[col] - 8, y + 8.0, value, 6.9, C["text"], FONT, "right")
            xx += widths[col]
        badge_fill, badge_ink = STATUS_STYLE[obj["status"]]
        label = obj["status"]
        c.setFont(FONT_B, 5.6)
        bw = pdfmetrics.stringWidth(label, FONT_B, 5.6) + 12
        bx = x0 + sum(widths[:-1]) + 8
        by = y + (row_h - 14) / 2
        round_rect(c, bx, by, bw, 14, badge_fill, radius=7)
        txt(c, bx + bw / 2, by + 4.2, label, 5.6, badge_ink, FONT_B, "center")

    table_bottom = body_top - len(TABLE_ROWS) * row_h
    notes_top = table_bottom - 20
    section_tag(c, M, notes_top, "Reading the ledger")
    gap, nw = 14, (CONTENT_W - 14) / 2
    note_y, note_h = 99, notes_top - 18 - 99
    note_y = 97
    note_h = notes_top - 15 - note_y
    if note_h < 110:
        raise ValueError(f"Telemetry notes do not fit: {note_h:.1f}pt")
    panel(c, M, note_y, nw, note_h)
    panel(c, M + nw + gap, note_y, nw, note_h)
    txt(c, M + 14, note_y + note_h - 22, "STATUS GATES", 7.2, C["navy"], FONT_B)
    gates = ("<b>Elevated:</b> Pc ≥ 10.0, packet age ≥ 120 min, or |Δalt| ≥ 0.50 km/day.<br/>"
             "<b>Watch:</b> Pc ≥ 4.0, packet age &gt; 30 min, or |Δalt| ≥ 0.20 km/day.<br/>"
             "<b>Nominal:</b> all three measures remain below the watch gates.")
    paragraph(c, gates, M + 14, note_y + note_h - 36, nw - 28, P_SMALL, note_h - 47)
    x2 = M + nw + gap
    txt(c, x2 + 14, note_y + note_h - 22, "AUDIT CAVEAT", 7.2, C["navy"], FONT_B)
    caveat = ("Rows are constructed examples. Packet age is a synthetic snapshot; Δalt is a synthetic 24-hour change. "
              "The Pc-like field has no source covariance or encounter geometry behind it. These status gates are demonstration rules, not approved flight thresholds.")
    paragraph(c, caveat, x2 + 14, note_y + note_h - 36, nw - 28, P_SMALL, note_h - 47)
    page_footer(c, 3)

# --------------------------------- page 4 --------------------------------
def risk_color(score: int) -> colors.Color:
    if score >= 15:
        return HexColor("#E6A5A9")
    if score >= 8:
        return HexColor("#F4D08A")
    return HexColor("#B8DCCB")


def draw_risk_matrix(c: canvas.Canvas, x: float, y: float, w: float, h: float) -> None:
    panel(c, x, y, w, h)
    txt(c, x + 16, y + h - 23, "Risk matrix", 9.2, C["navy"], FONT_B)
    txt(c, x + w - 15, y + h - 23, "LIKELIHOOD × IMPACT", 5.8, C["muted"], FONT_B, "right")
    cell = 34
    gx = x + 70
    gy = y + 77
    # Grid rows are consequence 1..5 from bottom up.
    for impact in range(1, 6):
        for likelihood in range(1, 6):
            xx = gx + (likelihood - 1) * cell
            yy = gy + (impact - 1) * cell
            score = likelihood * impact
            c.setFillColor(risk_color(score))
            c.setStrokeColor(C["white"])
            c.setLineWidth(1.2)
            c.rect(xx, yy, cell, cell, fill=1, stroke=1)
            txt(c, xx + cell / 2, yy + 4, str(score), 5.6, C["navy"], FONT, "center")
    # Axis labels and scales.
    for v in range(1, 6):
        txt(c, gx + (v - .5) * cell, gy - 12, str(v), 6.0, C["muted"], FONT_B, "center")
        txt(c, gx - 11, gy + (v - .5) * cell - 2, str(v), 6.0, C["muted"], FONT_B, "right")
    txt(c, gx + 2.5 * cell, gy - 26, "LIKELIHOOD  ·  RARE → FREQUENT", 5.7, C["muted"], FONT_B, "center")
    c.saveState()
    c.translate(x + 20, gy + 2.5 * cell)
    c.rotate(90)
    txt(c, 0, 0, "IMPACT  ·  LOW → SEVERE", 5.6, C["muted"], FONT_B, "center")
    c.restoreState()
    # Scenario markers. Position: (likelihood, consequence).
    risks = [("A", 3, 5), ("B", 4, 4), ("C", 3, 3), ("D", 2, 2)]
    for letter, likelihood, impact in risks:
        cx = gx + (likelihood - 0.5) * cell
        cy = gy + (impact - 0.5) * cell + 1
        c.setFillColor(C["navy"])
        c.setStrokeColor(C["white"])
        c.setLineWidth(0.8)
        c.circle(cx, cy, 8.2, fill=1, stroke=1)
        txt(c, cx, cy - 2.6, letter, 6.6, C["white"], FONT_B, "center")
    # Three compact risk bands below the plot.
    legend_y = y + 18
    for label, fill, ink, dx in [("LOW · 1–4", HexColor("#B8DCCB"), C["green"], 0),
                                 ("MODERATE · 5–12", HexColor("#F4D08A"), C["amber"], 93),
                                 ("HIGH · 15–25", HexColor("#E6A5A9"), C["red"], 207)]:
        c.setFillColor(fill)
        c.roundRect(x + 15 + dx, legend_y, 6, 6, 2, fill=1, stroke=0)
        txt(c, x + 25 + dx, legend_y + 0.4, label, 5.4, ink, FONT_B)


def draw_disposition(c: canvas.Canvas, x: float, y: float, w: float, h: float) -> None:
    panel(c, x, y, w, h)
    txt(c, x + 14, y + h - 23, "Audit disposition", 9.1, C["navy"], FONT_B)
    pill(c, x + 14, y + h - 52, "DEMO ONLY", C["amber_bg"], C["amber"], 6.0, 8, 16)
    txt(c, x + 14, y + h - 76, "Overall review", 6.3, C["muted"], FONT_B)
    txt(c, x + 14, y + h - 94, "NOT OPERATIONAL", 10.2, C["red"], FONT_B)
    line(c, x + 14, y + h - 106, x + w - 14, y + h - 106, C["rule"], 0.55)
    txt(c, x + 14, y + h - 125, "PRIORITY ACTIONS", 6.2, C["teal"], FONT_B)
    actions = [
        "A  Verify screening against source ephemerides + covariance.",
        "B  Check packet time tags, units, and stale-data rules.",
        "C  Approve alert thresholds and escalation ownership.",
    ]
    yy = y + h - 140
    for a in actions:
        c.setFillColor(C["teal"])
        c.circle(x + 17, yy - 4, 2.0, fill=1, stroke=0)
        ht = paragraph(c, a, x + 24, yy, w - 38, P_TINY, 37)
        yy -= max(31, ht + 9)
    line(c, x + 14, y + 41, x + w - 14, y + 41, C["rule"], 0.55)
    txt(c, x + 14, y + 25, "NO FLIGHT OR INVESTMENT APPROVAL", 5.6, C["red"], FONT_B)


def draw_qr(c: canvas.Canvas, x: float, y: float, size: float, payload: str) -> None:
    qr = qrcode.QRCode(version=None, error_correction=ERROR_CORRECT_M, box_size=1, border=4)
    qr.add_data(payload)
    qr.make(fit=True)
    matrix = qr.get_matrix()
    n = len(matrix)
    module = size / n
    c.setFillColor(C["white"])
    c.rect(x, y, size, size, fill=1, stroke=0)
    c.setFillColor(C["navy"])
    # Each dark module is a crisp vector square, not a raster image.
    for row, values in enumerate(matrix):
        for col, dark in enumerate(values):
            if dark:
                xx = x + col * module
                yy = y + (n - 1 - row) * module
                c.rect(xx, yy, module + 0.025, module + 0.025, fill=1, stroke=0)


def page4(c: canvas.Canvas) -> None:
    c.setFillColor(C["paper"])
    c.rect(0, 0, W, H, fill=1, stroke=0)
    page_header(c, 4)
    section_tag(c, M, 771, "04  /  Risk & sign-off")
    txt(c, M, 744, "Risk register and review record", 21, C["navy"], FONT_B)
    txt(c, M, 724, "Qualitative demonstration matrix; scenario positions are illustrative and not a live risk rating.", 8.0, C["muted"], FONT)
    gap = 13
    left_w = 325
    right_x = M + left_w + gap
    right_w = CONTENT_W - left_w - gap
    panel_y, panel_h = 426, 280
    draw_risk_matrix(c, M, panel_y, left_w, panel_h)
    draw_disposition(c, right_x, panel_y, right_w, panel_h)

    # Scenario key, kept separate from the matrix so every marker has a readable definition.
    key_y, key_h = 351, 62
    panel(c, M, key_y, CONTENT_W, key_h)
    txt(c, M + 14, key_y + key_h - 19, "SCENARIO KEY  /  DEMONSTRATION PLACEMENTS", 6.4, C["muted"], FONT_B)
    keys = [
        ("A", "Conjunction under-screening", "L3 × Impact 5"),
        ("B", "Covariance unavailable", "L4 × Impact 4"),
        ("C", "Stale telemetry snapshot", "L3 × Impact 3"),
        ("D", "Orbit-control excursion", "L2 × Impact 2"),
    ]
    kw = (CONTENT_W - 28) / 4
    for i, (letter, title, score) in enumerate(keys):
        xx = M + 14 + i * kw
        c.setFillColor(C["navy"])
        c.circle(xx + 8, key_y + 19, 7, fill=1, stroke=0)
        txt(c, xx + 8, key_y + 16.7, letter, 5.7, C["white"], FONT_B, "center")
        txt(c, xx + 20, key_y + 22, title, 5.8, C["text"], FONT_B)
        txt(c, xx + 20, key_y + 10, score, 5.6, C["muted"], FONT)

    # QR and human sign-off area.
    sx, sy, sw, sh = M, 88, CONTENT_W, 247
    panel(c, sx, sy, sw, sh)
    txt(c, sx + 16, sy + sh - 24, "Review & sign-off", 9.2, C["navy"], FONT_B)
    txt(c, sx + sw - 16, sy + sh - 23, "RECORD ID  /  ODST-Q4-DEMO", 6.0, C["muted"], FONT_B, "right")
    line(c, sx + 16, sy + sh - 37, sx + sw - 16, sy + sh - 37, C["rule"], 0.55)
    qr_payload = json.dumps({
        "record": "ODST-Q4-DEMO", "title": "Q4 Orbital Debris & Satellite Telemetry Analysis",
        "classification": "synthetic illustrative example", "objects": METRICS["count"],
        "issued": date.today().isoformat(), "revision": "1.0",
    }, sort_keys=True, separators=(",", ":"))
    qr_hash = hashlib.sha256(qr_payload.encode("utf-8")).hexdigest()[:12].upper()
    qx, qy, qsize = sx + 22, sy + 47, 112
    draw_qr(c, qx, qy, qsize, qr_payload)
    txt(c, qx + qsize / 2, sy + 35, "VECTOR QR  ·  METADATA", 5.7, C["muted"], FONT_B, "center")
    tx = sx + 160
    txt(c, tx, sy + sh - 64, "PREPARED BY", 6.0, C["muted"], FONT_B)
    txt(c, tx, sy + sh - 80, "Automated illustrative build", 8.0, C["navy"], FONT_B)
    txt(c, tx, sy + sh - 101, "REVIEWER", 6.0, C["muted"], FONT_B)
    line(c, tx, sy + sh - 121, sx + sw - 22, sy + sh - 121, C["muted"], 0.7)
    txt(c, tx, sy + sh - 145, "DISPOSITION", 6.0, C["muted"], FONT_B)
    pill(c, tx, sy + sh - 173, "DEMO ONLY · NOT FOR FLIGHT USE", C["red_bg"], C["red"], 6.0, 8, 16)
    txt(c, tx, sy + 56, f"Payload fingerprint  {qr_hash}", 6.1, C["muted"], FONT_I)
    txt(c, sx + 16, sy + 16, "QR encodes report metadata only; it does not link to telemetry or an external source.", 6.0, C["muted"], FONT_I)
    page_footer(c, 4)

# --------------------------- build / validation --------------------------
def build_pdf(output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(output), pagesize=A4, pageCompression=1)
    c.setTitle("Q4 Orbital Debris & Satellite Telemetry Analysis")
    c.setAuthor("Illustrative technical audit generator")
    c.setSubject("Four-page synthetic-data audit example; not operational")
    c.setCreator("generate_orbital_audit.py")
    draw_pages = [page1, page2, page3, page4]
    for idx, draw in enumerate(draw_pages, start=1):
        draw(c)
        if idx < TOTAL_PAGES:
            c.showPage()
    c.save()
    reader = PdfReader(str(output))
    if len(reader.pages) != TOTAL_PAGES:
        raise RuntimeError(f"Expected exactly {TOTAL_PAGES} pages; built {len(reader.pages)}")
    # Verify required headings, page numbering, and report caveats in extracted text.
    full_text = "\n".join(page.extract_text() or "" for page in reader.pages)
    required = [
        "Q4 ORBITAL DEBRIS &", "SATELLITE TELEMETRY", "ANALYSIS",
        "Orbital altitude scatter", "Collision-probability trend", "Telemetry sample ledger",
        "Risk register and review record", "PAGE 1 OF 4", "PAGE 4 OF 4",
        "NOT FOR OPERATIONAL USE", "SYNTHETIC",
    ]
    missing = [term for term in required if term.casefold() not in full_text.casefold()]
    if missing:
        raise RuntimeError(f"PDF text verification failed; missing: {missing}")
    if "\x00" in full_text:
        raise RuntimeError("Unexpected null character in extracted PDF text")
    notation_count = full_text.count("10⁻⁵")
    if notation_count != 6 or "10^-5" in full_text:
        raise RuntimeError(f"PDF notation verification failed; expected six 10⁻⁵ labels and no ASCII 10^-5, found {notation_count}")
    print(f"Built: {output}")
    print(f"Pages: {len(reader.pages)} (exact)")
    print(f"Objects: {METRICS['count']} | fresh ≤15 min: {METRICS['fresh']}/{METRICS['count']} ({METRICS['fresh_pct']}%) | elevated: {METRICS['elevated']}")
    print(f"Telemetry rows: {len(TABLE_ROWS)} | vector charts: 2 | vector QR: yes")
    print("Required text checks: PASS")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("Q4_Orbital_Debris_Satellite_Telemetry_Analysis.pdf"),
                        help="PDF output path (default: beside this script)")
    args = parser.parse_args()
    build_pdf(args.output.resolve())


if __name__ == "__main__":
    main()
