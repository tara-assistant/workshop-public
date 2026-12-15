"""Desktop input adapters. The live adapter keeps a tracked release path."""

from __future__ import annotations

from typing import Protocol
from collections import deque
import time
import sys


class DesktopSink(Protocol):
    def move_to(self, x: int, y: int) -> None: ...
    def click(self, button: str) -> None: ...
    def press(self, button: str) -> None: ...
    def release(self, button: str) -> None: ...
    def scroll(self, amount: int) -> None: ...
    def zoom(self, amount: int) -> None: ...
    def release_all(self) -> None: ...


class ActionFeedback:
    """Observe API attempts/returns, never claim the foreground app accepted input.

    Only the last 64 numeric/text event records survive. Motion does not overwrite
    the persistent click/down/up feedback. No logging or secondary input calls.
    """
    def __init__(self, sink):
        self.sink = sink
        self.events = deque(maxlen=64)
        self.last_action = "no action"
        self.last_failure = None
        self.serial = 0
        self._cleanup_pending = False

    def call(self, name, *args):
        self.serial += 1
        started = time.monotonic()
        label = " ".join((name, *(str(arg) for arg in args)))
        cleanup_pending = self._cleanup_pending
        if name in {"press", "click", "zoom"}:
            self._cleanup_pending = True  # delivery may precede an exception
        try:
            getattr(self.sink, name)(*args)
        except Exception:
            self.events.append((self.serial, name, started, time.monotonic(), "FAILED"))
            self.last_action = f"#{self.serial} {label} FAILED"
            self.last_failure = self.last_action
            raise
        if name in {"release_all", "release", "click", "zoom"}:
            self._cleanup_pending = False
        # Always attempt cleanup (including retries), but empty successful cleanup
        # must not erase a click or evict useful feedback. Failures above always record.
        if name == "release_all" and not cleanup_pending:
            return
        self.events.append((self.serial, name, started, time.monotonic(), "returned"))
        if name != "move_to":
            self.last_action = f"#{self.serial} {label} returned"

    def move_to(self, x, y): self.call("move_to", x, y)
    def click(self, button): self.call("click", button)
    def press(self, button): self.call("press", button)
    def release(self, button): self.call("release", button)
    def scroll(self, amount): self.call("scroll", amount)
    def zoom(self, amount): self.call("zoom", amount)
    def release_all(self): self.call("release_all")


class FractionalWheel:
    """Retain sub-tick movement, discard excess whole ticks at the safety cap.

    Reversal clears the previous direction's fraction. There is no queued output
    at rest after a large movement, and reset never emits anything.
    """
    def __init__(self, limit):
        self.limit = limit
        self.remainder = 0.0

    def reset(self):
        self.remainder = 0.0

    def step(self, delta):
        if delta * self.remainder < 0:
            self.reset()
        total = self.remainder + delta
        whole = int(total + (1e-9 if total >= 0 else -1e-9))
        self.remainder = total - whole
        return max(-self.limit, min(self.limit, whole))


class NullDesktopSink:
    """Dry-run sink: records nothing and never touches the operating system."""

    def move_to(self, x: int, y: int) -> None:
        return None

    def click(self, button: str) -> None:
        return None

    def press(self, button: str) -> None:
        return None

    def release(self, button: str) -> None:
        return None

    def scroll(self, amount: int) -> None:
        return None

    def zoom(self, amount: int) -> None:
        return None

    def release_all(self) -> None:
        return None


class PyAutoGuiSink:
    """Live mouse and Ctrl-wheel adapter; the corner fail-safe is enabled for normal calls."""

    def __init__(self) -> None:
        from .monitors import set_per_monitor_dpi_awareness

        set_per_monitor_dpi_awareness()  # must precede the PyAutoGUI import
        import pyautogui

        self._pg = pyautogui
        self._pg.FAILSAFE = True
        self._pg.PAUSE = 0.0
        self._buttons_down: set[str] = set()
        self._ctrl_down = False

    @property
    def screen_size(self) -> tuple[int, int]:
        size = self._pg.size()
        return int(size.width), int(size.height)

    def move_to(self, x: int, y: int) -> None:
        self._pg.moveTo(x, y)

    def click(self, button: str) -> None:
        # Use the tracked down/up path so exceptions cannot leave an unowned button.
        self.press(button)
        self.release(button)

    def press(self, button: str) -> None:
        if button not in {"left", "right"}:
            raise ValueError(f"Unsupported mouse button: {button}")
        if button not in self._buttons_down:
            # Conservatively own before calling: the OS may receive down before an error.
            self._buttons_down.add(button)
            self._pg.mouseDown(button=button)

    def release(self, button: str) -> None:
        if button in self._buttons_down:
            self._release_owned_inputs(buttons={button}, release_ctrl=False)

    @staticmethod
    def _wheel_data(amount: int, limit: int) -> int:
        # Installed PyAutoGUI Windows _scroll forwards its argument unchanged to
        # mouse_event dwData. Convert logical notches only here, at this boundary.
        ticks = max(-limit, min(limit, int(amount)))
        return ticks * (120 if sys.platform == "win32" else 1)

    def scroll(self, amount: int) -> None:
        data = self._wheel_data(amount, 4)
        if data:
            self._pg.scroll(data)

    def zoom(self, amount: int) -> None:
        data = self._wheel_data(amount, 3)
        if not data:
            return
        self._ctrl_down = True
        try:
            self._pg.keyDown("ctrl")
            self._pg.scroll(data)
        finally:
            self._release_owned_inputs(buttons=set(), release_ctrl=True)

    def release_all(self) -> None:
        self._release_owned_inputs(buttons=set(self._buttons_down), release_ctrl=self._ctrl_down)

    def _release_owned_inputs(self, buttons: set[str], release_ctrl: bool) -> None:
        # At a PyAutoGUI corner failsafe, mouseUp/keyUp would otherwise raise before
        # releasing. Temporarily bypass it only while releasing inputs this adapter owns.
        old_failsafe = self._pg.FAILSAFE
        self._pg.FAILSAFE = False
        errors: list[Exception] = []
        try:
            for button in tuple(buttons):
                try:
                    self._pg.mouseUp(button=button)
                except Exception as exc:
                    errors.append(exc)
                else:
                    self._buttons_down.discard(button)
            if release_ctrl and self._ctrl_down:
                try:
                    self._pg.keyUp("ctrl")
                except Exception as exc:
                    errors.append(exc)
                else:
                    self._ctrl_down = False
        finally:
            self._pg.FAILSAFE = old_failsafe
        if errors:
            raise errors[0]
