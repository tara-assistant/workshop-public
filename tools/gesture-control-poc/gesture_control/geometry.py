"""Pure geometry helpers for hand gestures and cursor mapping."""

from __future__ import annotations

from dataclasses import dataclass
from math import hypot, isfinite
from typing import Sequence


@dataclass(frozen=True)
class Point:
    x: float
    y: float


@dataclass(frozen=True)
class HandData:
    label: str
    points: tuple[Point, ...]
    # Camera frame width / height. Landmarks are normalized per axis, so distances
    # multiply x by this to be measured in the same units on both axes.
    aspect: float = 1.0


@dataclass(frozen=True)
class ScreenRect:
    """A rectangle in virtual-desktop pixels. left/top may be negative."""

    left: int
    top: int
    width: int
    height: int
    # For a spanning rectangle over several monitors: the real monitor rectangles.
    # Points are snapped into the nearest one so dead space and seams are never targeted.
    parts: tuple["ScreenRect", ...] = ()

    @property
    def aspect(self) -> float:
        return self.width / max(1, self.height)

    def _inner(self, u: float, v: float, inset: int) -> tuple[int, int]:
        u = min(1.0, max(0.0, u))
        v = min(1.0, max(0.0, v))
        ix = min(inset, max(0, (self.width - 1) // 2))
        iy = min(inset, max(0, (self.height - 1) // 2))
        x = self.left + ix + round(u * (self.width - 1 - 2 * ix))
        y = self.top + iy + round(v * (self.height - 1 - 2 * iy))
        return x, y

    def _clamp(self, x: int, y: int, inset: int) -> tuple[int, int]:
        ix = min(inset, max(0, (self.width - 1) // 2))
        iy = min(inset, max(0, (self.height - 1) // 2))
        return (
            min(self.left + self.width - 1 - ix, max(self.left + ix, x)),
            min(self.top + self.height - 1 - iy, max(self.top + iy, y)),
        )

    def point(self, u: float, v: float, inset: int = 2) -> tuple[int, int]:
        """Map unit coordinates to pixels, staying `inset` px inside every edge.

        With `parts`, the result is also snapped into the nearest part, inset likewise."""
        x, y = self._inner(u, v, inset)
        if not self.parts:
            return x, y
        best: tuple[int, int] | None = None
        best_cost = -1
        for part in self.parts:
            cx, cy = part._clamp(x, y, inset)
            cost = (cx - x) ** 2 + (cy - y) ** 2
            if best is None or cost < best_cost:
                best, best_cost = (cx, cy), cost
        assert best is not None
        return best


@dataclass(frozen=True)
class ActiveBox:
    """Rectangle inside the camera frame (normalized) that maps to the whole target."""

    x0: float
    y0: float
    width: float
    height: float

    def unit(self, x: float, y: float) -> tuple[float, float]:
        """Unit coordinates of a camera point, clamped to the box."""
        u, v = self.unit_free(x, y)
        return min(1.0, max(0.0, u)), min(1.0, max(0.0, v))

    def unit_free(self, x: float, y: float) -> tuple[float, float]:
        """Unit coordinates without clamping (for displacements)."""
        return (x - self.x0) / self.width, (y - self.y0) / self.height


BOX_MIN_WIDTH = 0.25
BOX_MAX_WIDTH = 0.95
BOX_MAX_HEIGHT = 0.95


def make_active_box(
    camera_aspect: float,
    target_aspect: float,
    width_fraction: float = 0.6,
    center_x: float = 0.5,
    center_y: float = 0.5,
) -> ActiveBox:
    """Build a box with the same pixel aspect as the target, so a hand move of a given
    length moves the cursor the same distance per axis (no stretching)."""
    camera_aspect = max(camera_aspect, 0.1)
    target_aspect = max(target_aspect, 0.1)
    width = min(BOX_MAX_WIDTH, max(BOX_MIN_WIDTH, width_fraction))
    height = width * camera_aspect / target_aspect
    if height > BOX_MAX_HEIGHT:
        height = BOX_MAX_HEIGHT
        width = height * target_aspect / camera_aspect
    cx = min(1.0 - width / 2.0, max(width / 2.0, center_x))
    cy = min(1.0 - height / 2.0, max(height / 2.0, center_y))
    return ActiveBox(cx - width / 2.0, cy - height / 2.0, width, height)


def distance(a: Point, b: Point, aspect: float = 1.0) -> float:
    return hypot((a.x - b.x) * aspect, a.y - b.y)


def _palm_width(points: Sequence[Point], aspect: float = 1.0) -> float:
    if len(points) < 21:
        return 0.05
    return max(distance(points[5], points[17], aspect), 0.05)


def pinch_ratio(points: Sequence[Point], other_tip: int = 8, aspect: float = 1.0) -> float:
    """Thumb-tip distance to another fingertip, normalized by palm width."""
    if len(points) < 21:
        return 1.0
    return distance(points[4], points[other_tip], aspect) / _palm_width(points, aspect)


def update_pinch(ratio: float, was_pinched: bool) -> bool:
    """Use separate close/open thresholds to prevent gesture chatter."""
    return ratio < (0.48 if was_pinched else 0.30)


def _finger_extended(points: Sequence[Point], tip: int, pip: int, held: bool = False) -> bool:
    # The POC assumes the palm faces the camera and extended fingers point up.
    return points[tip].y < points[pip].y - (0.005 if held else 0.015)


def classify_hand(points: Sequence[Point], pinched: bool, previous: str = "idle") -> str:
    """Return pinch, scroll, point, or idle for the supported one-hand modes."""
    if pinched:
        return "pinch"
    if len(points) < 21:
        return "idle"
    index = _finger_extended(points, 8, 6, previous in {"point", "scroll"})
    middle = _finger_extended(points, 12, 10, previous == "scroll")
    ring = _finger_extended(points, 16, 14)
    pinky = _finger_extended(points, 20, 18)
    if index and middle and not ring and not pinky:
        return "scroll"
    if index and not middle and not ring and not pinky:
        return "point"
    return "idle"


def palm_center_y(points: Sequence[Point]) -> float:
    return (points[0].y + points[9].y) / 2.0


def pinch_center(points: Sequence[Point]) -> Point:
    return Point((points[4].x + points[8].x) / 2.0, (points[4].y + points[8].y) / 2.0)


def two_hand_pinch_distance(first: Sequence[Point], second: Sequence[Point], aspect: float = 1.0) -> float:
    return distance(pinch_center(first), pinch_center(second), aspect)


def finite_point(point: Point) -> bool:
    return isfinite(point.x) and isfinite(point.y)
