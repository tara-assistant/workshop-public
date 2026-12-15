"""Pure drawing for the one-window console: an opaque left control panel with the camera view
below it (a thumbnail), or beside it when expanded.

Nothing here talks to Windows, opens the camera or sends input. Everything is rendered into
plain BGR arrays, so it can be unit-tested and previewed as a PNG without a display.
"""

from __future__ import annotations

from pathlib import Path
from typing import Callable, Sequence

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

# The only strings a click in the window can turn into app commands.
ALLOWED_COMMANDS = frozenset({
    "box_larger", "box_smaller",
    "hand:right", "hand:left", "hand:any",
    "smooth:low", "smooth:medium", "smooth:high",
})
UI_ONLY = frozenset({"video_toggle"})  # handled by the window itself, never by the controller

CYAN = (127, 240, 255)
AMBER = (255, 213, 122)
WHITE = (255, 255, 255)
GREEN = (125, 255, 196)
RED = (255, 122, 107)
GREY = (150, 165, 178)
INK = (235, 245, 252)
PANEL_BG = (15, 21, 30)
VIDEO_BG = (8, 11, 16)

PANEL_WIDTH = 224
BIG_VIDEO_WIDTH = 880


def click_command(region: str | None) -> str | None:
    """What a click on a region may do: a whitelisted command, the UI-only toggle, or nothing."""
    if region in ALLOWED_COMMANDS:
        return region
    if region == "video_toggle":
        return "toggle_video"
    return None


def _blend(rgb: Sequence[int], opacity: float, background: Sequence[int] = PANEL_BG) -> tuple[int, int, int]:
    return tuple(int(round(c * opacity + b * (1.0 - opacity))) for c, b in zip(rgb, background))  # type: ignore[return-value]


# text colours: the old see-through styles, pre-blended onto the solid panel
_TEXT = {
    "ink": _blend(INK, 0.97),
    "muted": _blend((226, 240, 250), 0.70),
    "cyan": _blend(CYAN, 0.98),
    "amber": _blend(AMBER, 0.95),
    "red": _blend(RED, 0.95),
}

GESTURES = (
    ("point", "Point", "move the cursor"),
    ("pinch", "Pinch", "click, hold to drag"),
    ("rclick", "Middle pinch", "right click"),
    ("scroll", "Two fingers", "scroll"),
    ("zoom", "Two-hand pinch", "spread to zoom"),
)

_FONT_FILES = {
    "semibold": ("seguisb.ttf", "segoeuib.ttf"),
    "regular": ("segoeui.ttf",),
    "light": ("segoeuisl.ttf", "segoeuil.ttf", "segoeui.ttf"),
}


def gesture_from_mode(mode: str) -> str | None:
    """Which gesture row to light, from the controller's mode text."""
    text = (mode or "").upper()
    if text.startswith("POINTER"):
        return "point"
    if text.startswith(("PINCH", "DRAG")):
        return "rclick" if "RIGHT" in text else "pinch"
    if text.startswith("SCROLL"):
        return "scroll"
    if text.startswith("ZOOM · SPREAD"):
        return "zoom"
    return None


def status_text(state: dict) -> tuple[str, tuple[int, int, int]]:
    live = bool(state.get("live"))
    armed = bool(state.get("armed"))
    if state.get("warning"):
        return "RELEASE ERROR", RED
    if state.get("signal_lost"):
        return "NO SIGNAL", GREY
    if not armed:
        return ("LIVE · DISARMED" if live else "DRY RUN · DISARMED"), GREY
    if state.get("stale"):
        return "TRACKING STALE", AMBER
    return ("LIVE · ARMED", GREEN) if live else ("DRY RUN · ARMED", AMBER)


def state_key(state: dict) -> tuple:
    """Everything the panel draws, so the app re-renders it only when something changed."""
    return tuple(state.get(name) for name in (
        "armed", "live", "mode", "message", "warning", "stale", "hand_pref",
        "box_width", "smoothing", "video_expanded", "action"))


class _Ink:
    """One RGB picture drawn straight with PIL: antialiased text and translucent fills, no masks."""

    def __init__(self, width: int, height: int) -> None:
        self.image = Image.new("RGB", (width, height), PANEL_BG)
        self.draw = ImageDraw.Draw(self.image, "RGBA")

    def text(self, style: str, string: str, x: int, y: int, font) -> None:
        self.draw.text((x, y), string, font=font, fill=_TEXT[style])

    def right(self, style: str, string: str, x_right: int, y: int, font) -> None:
        self.text(style, string, x_right - int(font.getlength(string)), y, font)

    def centered(self, style: str, string: str, cx: int, cy: int, font) -> None:
        self.draw.text((cx, cy), string, font=font, fill=_TEXT[style], anchor="mm")

    def spaced(self, style: str, string: str, x: int, y: int, font, spacing: int = 2) -> None:
        for char in string:
            self.draw.text((x, y), char, font=font, fill=_TEXT[style])
            x += int(font.getlength(char)) + spacing

    def rect(self, box, radius: int, fill=None, outline=None) -> None:
        self.draw.rounded_rectangle(box, radius, fill=fill, outline=outline, width=1)

    def rule(self, x0: int, x1: int, y: int) -> None:
        self.draw.line((x0, y, x1, y), fill=(255, 255, 255, 41), width=1)

    def dot(self, cx: int, cy: int, radius: int, rgb, lit: bool) -> None:
        for step in range(4, 0, -1):  # a cheap glow: wider, fainter rings first
            r = radius + step * max(1, radius // 3)
            self.draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(*rgb, 20 if lit else 5))
        self.draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=(*rgb, 250))


class Panel:
    """One opaque control panel. Rendering is cheap enough to redo whenever the state changes."""

    WIDTH = PANEL_WIDTH

    def __init__(self, scale: float = 1.0) -> None:
        self.scale = max(0.6, min(3.0, scale))
        self._fonts: dict[tuple[str, int], ImageFont.ImageFont] = {}

    def s(self, value: float) -> int:
        return int(round(value * self.scale))

    def font(self, kind: str, size: int):
        key = (kind, self.s(size))
        if key not in self._fonts:
            font = None
            for name in _FONT_FILES[kind]:
                path = Path("C:/Windows/Fonts") / name
                if path.is_file():
                    try:
                        font = ImageFont.truetype(str(path), key[1])
                    except OSError:
                        font = None
                    if font is not None:
                        break
            if font is None:
                try:
                    font = ImageFont.load_default(size=key[1])
                except TypeError:
                    font = ImageFont.load_default()
            self._fonts[key] = font
        return self._fonts[key]

    @property
    def width(self) -> int:
        return self.s(self.WIDTH)

    def slot_size(self) -> tuple[int, int]:
        inner = self.width - 2 * self.s(16)
        return inner, round(inner * 9 / 16)

    def height(self) -> int:
        # header 16+26, status 50, rule 10, F8/F9 2*22+12, three 56 px groups, gestures 18+5*34+8,
        # footer 94, camera header 30, thumbnail 108, bottom padding 14
        return self.s(16 + 26 + 50 + 10 + 2 * 22 + 12 + 3 * 56 + 18 + 5 * 34 + 8 + 94 + 30) \
            + self.slot_size()[1] + self.s(14)

    def render(self, state: dict, hover: str | None = None):
        """Return (BGR image, regions, slot). regions are [(name, (x0, y0, x1, y1))]; slot is the
        (x, y, w, h) rectangle where the camera thumbnail goes."""
        width, height = self.width, self.height()
        ink = _Ink(width, height)
        regions: list[tuple[str, tuple[int, int, int, int]]] = []
        label, dot_rgb = status_text(state)
        s = self.s
        hover_fill = (255, 255, 255, 26)
        lit_fill = (127, 240, 255, 33)
        accent = (*CYAN, 242)

        pad = s(16)
        inner = width - 2 * pad
        y = s(16)
        ink.spaced("muted", "GESTURE CONTROL", pad, y, self.font("semibold", 10), spacing=s(2.2))
        y += s(26)

        # status
        ink.dot(pad + s(6), y + s(12), s(5), dot_rgb, bool(state.get("armed")))
        ink.text("ink", label, pad + s(22), y, self.font("semibold", 14))
        ink.text("muted", str(state.get("mode", ""))[:30], pad + s(22), y + s(22), self.font("light", 12))
        y += s(50)

        ink.rule(pad, width - pad, y)
        y += s(10)

        # keyboard-only controls: shown, not clickable
        for name, key in (("Arm", "F8"), ("Disarm", "F9")):
            ink.text("ink", name, pad, y, self.font("regular", 13))
            ink.right("amber", key, width - pad, y + s(1), self.font("semibold", 12))
            y += s(22)
        y += s(12)

        # hand
        ink.spaced("muted", "HAND", pad, y, self.font("semibold", 9), spacing=s(2.2))
        y += s(18)
        options = (("hand:right", "Right", "right"), ("hand:left", "Left", "left"), ("hand:any", "Either", "any"))
        self._segmented(ink, regions, options, state.get("hand_pref", "right"), hover, pad, y, inner, s(28))
        y += s(28) + s(10)

        # reach
        ink.spaced("muted", "REACH", pad, y, self.font("semibold", 9), spacing=s(2.2))
        y += s(18)
        cell = s(44)
        minus = (pad, y, pad + cell, y + s(28))
        plus = (width - pad - cell, y, width - pad, y + s(28))
        for name, rect, glyph in (("box_smaller", minus, "−"), ("box_larger", plus, "+")):
            regions.append((name, rect))
            ink.rect(rect, s(8), fill=hover_fill if hover == name else None, outline=(255, 255, 255, 41))
            ink.centered("ink", glyph, (rect[0] + rect[2]) // 2, rect[1] + s(13), self.font("regular", 18))
        ink.centered("ink", f"{float(state.get('box_width', 0.6)):.2f}", width // 2, y + s(13),
                     self.font("semibold", 15))
        y += s(28) + s(10)

        # smoothing
        ink.spaced("muted", "SMOOTHING", pad, y, self.font("semibold", 9), spacing=s(2.2))
        y += s(18)
        options = (("smooth:low", "Low", "low"), ("smooth:medium", "Med", "medium"), ("smooth:high", "High", "high"))
        self._segmented(ink, regions, options, state.get("smoothing", "medium"), hover, pad, y, inner, s(28))
        y += s(28) + s(10)

        # gestures
        ink.spaced("muted", "GESTURES", pad, y, self.font("semibold", 9), spacing=s(2.2))
        y += s(18)
        active = gesture_from_mode(str(state.get("mode", ""))) if state.get("armed") else None
        for key, name, sub in GESTURES:
            row = (pad - s(8), y, width - pad + s(8), y + s(32))
            if key == active:
                ink.rect(row, s(8), fill=lit_fill)
                ink.draw.rectangle((row[0], row[1] + s(6), row[0] + s(2), row[3] - s(6)), fill=accent)
            ink.text("ink" if key == active else "muted", name, pad + s(4), y + s(2), self.font("regular", 13))
            ink.text("muted", sub, pad + s(4), y + s(17), self.font("light", 10.5))
            y += s(34)
        y += s(8)

        # Six lines retain both instructions and input feedback in the same window.
        # Warnings lead; failed API feedback stays red and is never replaced by success.
        warning = str(state.get("warning") or "")
        budget = 2 if warning else 3
        blocks = ([("red", warning, 2)] if warning else []) + [
            ("ink", str(state.get("message") or ""), budget),
            ("red" if "FAILED" in str(state.get("action", "")) else "muted",
             str(state.get("action") or "no action"), budget),
        ]
        row = 0
        for colour, note, count in blocks:
            chunks = _wrap(note, 32)
            for index, chunk in enumerate(chunks[:count]):
                if index == count - 1 and len(chunks) > count:
                    chunk = chunk[:29] + "..."
                ink.text(colour, chunk, pad, y + row * s(15), self.font("light", 11))
                row += 1
        y += s(94)

        # camera header with its expand button, then the thumbnail slot
        ink.rule(pad, width - pad, y - s(4))
        ink.spaced("muted", "CAMERA", pad, y + s(4), self.font("semibold", 9), spacing=s(2.2))
        button = (width - pad - s(74), y, width - pad, y + s(24))
        regions.append(("video_toggle", button))
        ink.rect(button, s(8), fill=hover_fill if hover == "video_toggle" else None, outline=(255, 255, 255, 41))
        ink.centered("cyan", "Shrink" if state.get("video_expanded") else "Expand",
                     (button[0] + button[2]) // 2, button[1] + s(11), self.font("semibold", 11))
        y += s(30)
        slot_w, slot_h = self.slot_size()
        slot = (pad, y, slot_w, slot_h)

        image = np.ascontiguousarray(np.asarray(ink.image)[..., ::-1])
        image[:, -1] = (60, 52, 44)  # one-pixel divider against the camera area
        return image, regions, slot

    def _segmented(self, ink, regions, options, current, hover, x, y, total_w, h):
        s = self.s
        count = len(options)
        for index, (name, label, value) in enumerate(options):
            rect = (x + index * total_w // count, y, x + (index + 1) * total_w // count, y + h)
            regions.append((name, rect))
            if hover == name:
                ink.rect(rect, s(8), fill=(255, 255, 255, 26))
            selected = value == current
            ink.centered("cyan" if selected else "muted", label, (rect[0] + rect[2]) // 2, rect[1] + h // 2 - s(1),
                         self.font("semibold" if selected else "regular", 13))
            if selected:
                ink.draw.rectangle((rect[0] + s(10), rect[3] - s(3), rect[2] - s(10), rect[3] - s(2)),
                                   fill=(*CYAN, 242))


def _wrap(text: str, width: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        if len(current) + len(word) + (1 if current else 0) > width:
            if current:
                lines.append(current)
            current = word
        else:
            current = f"{current} {word}".strip()
    if current:
        lines.append(current)
    return lines


def region_at(regions: Sequence[tuple[str, tuple[int, int, int, int]]], x: int, y: int) -> str | None:
    for name, (x0, y0, x1, y1) in regions:
        if x0 <= x < x1 and y0 <= y < y1:
            return name
    return None


# ---------------------------------------------------------------------------
# the window: panel on the left, camera below it or beside it
# ---------------------------------------------------------------------------

def fit_video(frame: np.ndarray, width: int, height: int | None = None) -> np.ndarray:
    """Resize to `width`, keeping the true aspect unless an explicit height is given."""
    h, w = frame.shape[:2]
    target_h = height if height is not None else max(1, round(h * width / w))
    interpolation = cv2.INTER_AREA if w > width else cv2.INTER_LINEAR
    return cv2.resize(frame, (width, target_h), interpolation=interpolation)


def compose(panel_image: np.ndarray, slot: tuple[int, int, int, int], frame: np.ndarray | None,
            expanded: bool, annotate: Callable[[np.ndarray, bool], None] | None = None,
            big_width: int = BIG_VIDEO_WIDTH, waiting: str = "Waiting for camera frames...",
            mirror: bool = False) -> np.ndarray:
    """Build the window picture. Collapsed: the panel with a thumbnail in its slot. Expanded:
    the panel with a large camera view to its right. `annotate(image, big)` draws on the
    resized camera picture (skeleton, box, readouts) so lines stay thin at any size; the
    picture is never stretched, it is letterboxed when its shape differs from the slot."""
    panel_h, panel_w = panel_image.shape[:2]
    sx, sy, sw, sh = slot

    def prepared(width: int, height: int) -> np.ndarray:
        if frame is None:
            image = np.full((height, width, 3), VIDEO_BG[::-1], dtype=np.uint8)
            cv2.putText(image, waiting, (12, height // 2), cv2.FONT_HERSHEY_SIMPLEX, 0.45,
                        (200, 210, 220), 1, cv2.LINE_AA)
            if annotate is not None:
                annotate(image, expanded)
            return image
        fh, fw = frame.shape[:2]
        scale = min(width / fw, height / fh)
        inner_w, inner_h = max(1, round(fw * scale)), max(1, round(fh * scale))
        inner = fit_video(frame, inner_w, inner_h)
        if mirror:
            inner = cv2.flip(inner, 1)
        if annotate is not None:
            annotate(inner, expanded)
        if (inner_w, inner_h) == (width, height):
            return inner
        image = np.full((height, width, 3), VIDEO_BG[::-1], dtype=np.uint8)
        ox, oy = (width - inner_w) // 2, (height - inner_h) // 2
        image[oy:oy + inner_h, ox:ox + inner_w] = inner
        return image

    if not expanded:
        canvas = panel_image.copy()
        canvas[sy:sy + sh, sx:sx + sw] = prepared(sw, sh)
        return canvas

    aspect = frame.shape[1] / max(1, frame.shape[0]) if frame is not None else 16 / 9
    big_h = max(1, round(big_width / aspect))
    height = max(panel_h, big_h)
    canvas = np.empty((height, panel_w + big_width, 3), dtype=np.uint8)
    canvas[:] = VIDEO_BG[::-1]
    canvas[:panel_h, :panel_w] = panel_image
    if panel_h < height:
        canvas[panel_h:, :panel_w] = PANEL_BG[::-1]
    canvas[:big_h, panel_w:] = prepared(big_width, big_h)
    # in the slot, say where the picture went
    slot_fill = np.full((sh, sw, 3), VIDEO_BG[::-1], dtype=np.uint8)
    cv2.putText(slot_fill, "Camera view is open", (12, sh // 2 - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.42,
                (170, 185, 200), 1, cv2.LINE_AA)
    cv2.putText(slot_fill, "at the right", (12, sh // 2 + 16), cv2.FONT_HERSHEY_SIMPLEX, 0.42,
                (170, 185, 200), 1, cv2.LINE_AA)
    canvas[sy:sy + sh, sx:sx + sw] = slot_fill
    return canvas
