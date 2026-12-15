"""Pure smoothing filters. No OS or camera access."""

from __future__ import annotations

from math import hypot, pi

# (min_cutoff Hz, beta). Higher min_cutoff = less lag but more jitter at rest;
# higher beta = less lag while moving fast.
SMOOTHING_PRESETS: dict[str, tuple[float, float]] = {
    "low": (3.0, 45.0),
    "medium": (1.5, 30.0),
    "high": (0.8, 22.0),
}


def _alpha(cutoff: float, dt: float) -> float:
    tau = 1.0 / (2.0 * pi * cutoff)
    return 1.0 / (1.0 + tau / dt)


class OneEuro2D:
    """One Euro filter for a 2-D point, using the shared speed of both axes.

    Steady when the point moves slowly, responsive when it moves quickly.
    Timestamps are seconds and must not go backwards.
    """

    MAX_DT = 0.25
    MIN_DT = 1e-4

    def __init__(self, min_cutoff: float = 1.5, beta: float = 12.0, d_cutoff: float = 1.0, speed_floor: float = 0.03) -> None:
        self.min_cutoff = min_cutoff
        self.beta = beta
        self.d_cutoff = d_cutoff
        self.speed_floor = speed_floor
        self._xy: tuple[float, float] | None = None
        self._d: tuple[float, float] = (0.0, 0.0)
        self._t: float | None = None

    def reset(self, xy: tuple[float, float] | None = None, t: float | None = None) -> None:
        self._xy = xy
        self._d = (0.0, 0.0)
        self._t = t if xy is not None else None

    @property
    def value(self) -> tuple[float, float] | None:
        return self._xy

    def update(self, xy: tuple[float, float], t: float) -> tuple[float, float]:
        if self._xy is None or self._t is None:
            self._xy = xy
            self._t = t
            self._d = (0.0, 0.0)
            return xy
        dt = t - self._t
        if dt < self.MIN_DT:
            return self._xy
        dt = min(dt, self.MAX_DT)
        px, py = self._xy
        raw_dx = (xy[0] - px) / dt
        raw_dy = (xy[1] - py) / dt
        a_d = _alpha(self.d_cutoff, dt)
        dx = self._d[0] + a_d * (raw_dx - self._d[0])
        dy = self._d[1] + a_d * (raw_dy - self._d[1])
        cutoff = self.min_cutoff + self.beta * max(0.0, hypot(dx, dy) - self.speed_floor)
        a = _alpha(cutoff, dt)
        new = (px + a * (xy[0] - px), py + a * (xy[1] - py))
        self._xy = new
        self._d = (dx, dy)
        self._t = t
        return new
