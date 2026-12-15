"""Monitor discovery and target selection. Reading monitors sends no input."""

from __future__ import annotations

from dataclasses import dataclass

from .geometry import ScreenRect


@dataclass(frozen=True)
class Target:
    """Something the hand can be mapped onto: one monitor or the whole desktop."""

    name: str
    rect: ScreenRect
    primary: bool = False
    is_all: bool = False

    def describe(self) -> str:
        r = self.rect
        return f"{self.name} {r.width}x{r.height} at ({r.left},{r.top})"


def set_per_monitor_dpi_awareness() -> str:
    """Make coordinates physical pixels on every monitor. Call before PyAutoGUI loads.

    PyAutoGUI sets only system-level DPI awareness on import; with monitors at
    different scaling that would misplace the cursor on the non-primary one.
    Windows keeps the first setting made, so this must run first.
    """
    try:
        import ctypes

        user32 = ctypes.windll.user32
    except Exception:
        return "not Windows: DPI awareness unchanged"
    try:
        user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        user32.SetProcessDpiAwarenessContext.restype = ctypes.c_int
        if user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):  # PER_MONITOR_AWARE_V2
            return "per-monitor v2"
    except Exception:
        pass
    try:
        hr = ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
        if hr == 0:
            return "per-monitor"
    except Exception:
        pass
    try:
        user32.SetProcessDPIAware()
        return "system (per-monitor unavailable or already set)"
    except Exception:
        return "unchanged"


def enumerate_monitors() -> list[Target]:
    """List monitors, primary first, in virtual-desktop pixels. Falls back to one screen."""
    found: list[Target] = []
    try:
        import ctypes
        from ctypes import wintypes

        class RECT(ctypes.Structure):
            _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                        ("right", ctypes.c_long), ("bottom", ctypes.c_long)]

        class MONITORINFOEXW(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", RECT), ("rcWork", RECT),
                        ("dwFlags", wintypes.DWORD), ("szDevice", ctypes.c_wchar * 32)]

        proc_type = ctypes.WINFUNCTYPE(ctypes.c_int, wintypes.HANDLE, wintypes.HDC,
                                       ctypes.POINTER(RECT), wintypes.LPARAM)
        user32 = ctypes.windll.user32
        user32.EnumDisplayMonitors.argtypes = [wintypes.HDC, ctypes.POINTER(RECT), proc_type, wintypes.LPARAM]
        user32.EnumDisplayMonitors.restype = wintypes.BOOL
        user32.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.POINTER(MONITORINFOEXW)]
        user32.GetMonitorInfoW.restype = wintypes.BOOL

        raw: list[tuple[str, ScreenRect, bool]] = []

        def callback(handle, _hdc, _rect, _lparam):
            info = MONITORINFOEXW()
            info.cbSize = ctypes.sizeof(MONITORINFOEXW)
            if user32.GetMonitorInfoW(handle, ctypes.byref(info)):
                m = info.rcMonitor
                rect = ScreenRect(int(m.left), int(m.top), int(m.right - m.left), int(m.bottom - m.top))
                raw.append((info.szDevice.strip("\\."), rect, bool(info.dwFlags & 1)))
            return 1

        user32.EnumDisplayMonitors(None, None, proc_type(callback), 0)
        raw.sort(key=lambda item: (not item[2], item[1].left, item[1].top))
        found = [Target(name, rect, primary) for name, rect, primary in raw if rect.width > 0 and rect.height > 0]
    except Exception:
        found = []
    if not found:
        width, height = 1920, 1080
        try:
            import ctypes

            width = max(1, int(ctypes.windll.user32.GetSystemMetrics(0)))
            height = max(1, int(ctypes.windll.user32.GetSystemMetrics(1)))
        except Exception:
            pass
        found = [Target("PRIMARY", ScreenRect(0, 0, width, height), True)]
    return found


def build_targets(monitors: list[Target]) -> list[Target]:
    """Monitors in order, plus one 'ALL' target spanning the desktop when there are several."""
    targets = list(monitors)
    if len(monitors) > 1:
        left = min(m.rect.left for m in monitors)
        top = min(m.rect.top for m in monitors)
        right = max(m.rect.left + m.rect.width for m in monitors)
        bottom = max(m.rect.top + m.rect.height for m in monitors)
        targets.append(Target("ALL MONITORS", ScreenRect(left, top, right - left, bottom - top, tuple(m.rect for m in monitors)), False, True))
    return targets


def choose_start(targets: list[Target], spec: str) -> int:
    """Index of the starting target for `primary`, `all`, or a 1-based monitor number."""
    spec = (spec or "primary").strip().lower()
    if spec == "all":
        for index, target in enumerate(targets):
            if target.is_all:
                return index
        return 0
    if spec == "primary":
        for index, target in enumerate(targets):
            if target.primary:
                return index
        return 0
    try:
        number = int(spec)
    except ValueError as exc:
        raise ValueError(f"--monitor must be primary, all, or a number; got {spec!r}") from exc
    singles = [i for i, t in enumerate(targets) if not t.is_all]
    if not 1 <= number <= len(singles):
        raise ValueError(f"--monitor {number} is out of range; found {len(singles)} monitor(s)")
    return singles[number - 1]
