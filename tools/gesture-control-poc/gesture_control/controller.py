"""Serialized, testable gesture-to-mouse state machine."""

from __future__ import annotations

from typing import Protocol, Sequence

from math import isfinite
from .results import MAX_RESULT_AGE
from .desktop import ActionFeedback, FractionalWheel
from .filters import SMOOTHING_PRESETS, OneEuro2D
from .geometry import (
    ActiveBox,
    HandData,
    ScreenRect,
    classify_hand,
    make_active_box,
    palm_center_y,
    pinch_ratio,
    two_hand_pinch_distance,
    update_pinch,
)


class DesktopSink(Protocol):
    def move_to(self, x: int, y: int) -> None: ...
    def click(self, button: str) -> None: ...
    def press(self, button: str) -> None: ...
    def release(self, button: str) -> None: ...
    def scroll(self, amount: int) -> None: ...
    def zoom(self, amount: int) -> None: ...
    def release_all(self) -> None: ...


class GestureController:
    PINCH_DWELL_SECONDS = 0.22
    PINCH_OPEN_GRACE_SECONDS = 0.10  # covers a 15 fps interval plus modest scheduling jitter
    SCROLL_GAIN = 100.0
    ZOOM_GAIN = 60.0
    EDGE_INSET = 2
    BOX_STEP = 0.05

    def __init__(
        self,
        sink: DesktopSink,
        screen_width: int,
        screen_height: int,
        *,
        preferred_hand: str = "right",
        box_width: float = 0.6,
        smoothing: str = "medium",
        lost_hand_disarm_seconds: float | None = None,
    ) -> None:
        # None: stay armed when no hand is visible (input is still released at once).
        self.lost_hand_disarm_seconds = lost_hand_disarm_seconds
        self.feedback = ActionFeedback(sink)
        self.sink = self.feedback
        self._scroll_wheel = FractionalWheel(4)
        self._zoom_wheel = FractionalWheel(3)
        self._sample_time = None
        self._last_sample_time = float("-inf")
        self._pose = "idle"
        self.target = ScreenRect(0, 0, screen_width, screen_height)
        self.target_name = "SCREEN"
        self.preferred_hand = preferred_hand.lower()
        self.box_width = min(0.9, max(0.3, box_width))
        self.box_center = (0.5, 0.5)
        self.camera_aspect = 4.0 / 3.0
        min_cutoff, beta = SMOOTHING_PRESETS.get(smoothing, SMOOTHING_PRESETS["medium"])
        self._filter = OneEuro2D(min_cutoff=min_cutoff, beta=beta)
        self.smoothing_name = smoothing if smoothing in SMOOTHING_PRESETS else "medium"
        self.armed = False
        self.mode = "DISARMED"
        self.message = "Press F8 to arm"
        self.last_cursor: tuple[int, int] | None = None
        self.last_uv: tuple[float, float] | None = None
        self._last_emitted_cursor: tuple[int, int] | None = None
        self._anchor_uv: tuple[float, float] | None = None
        self._ref_uv: tuple[float, float] | None = None
        self.release_warning: str | None = None
        self._selected_label: str | None = None
        self._pinch_states: dict[str, tuple[bool, bool]] = {}
        self._pinch_started_at: float | None = None
        self._last_pinch_at: float | None = None
        self._candidate_button: str | None = None
        self._button_down: str | None = None
        self._scroll_y: float | None = None
        self._zoom_active = False
        self._zoom_distance: float | None = None
        self._zoom_labels: set[str] = set()
        self._require_pinch_release = False
        self._lost_hand_since: float | None = None

    # ----- view configuration -------------------------------------------------

    @property
    def box(self) -> ActiveBox:
        return make_active_box(
            self.camera_aspect, self.target.aspect, self.box_width, self.box_center[0], self.box_center[1]
        )

    def set_camera_aspect(self, aspect: float) -> None:
        if aspect > 0:
            self.camera_aspect = aspect

    def set_target(self, rect: ScreenRect, name: str = "SCREEN") -> None:
        """Switch monitor. Held input is released first so nothing is dragged across."""
        self.target = rect
        self.target_name = name
        if not self.armed:
            self._reset_cursor_state()
            return
        self._safe_release_all()
        if self.release_warning is not None:
            self.disarm("Input release failed; press F8 after cleanup succeeds")
            return
        self._clear_gestures()
        self._require_pinch_release = True  # a pinch still held must not press on the new target
        self.message = f"Target: {name}"

    @property
    def selected_label(self) -> str | None:
        return self._selected_label

    def _interrupt_gestures(self, message: str) -> None:
        """Release held input and require pinches to open, after a settings change."""
        if not self.armed:
            self._reset_cursor_state()
            self._selected_label = None
            self.message = message
            return
        self._safe_release_all()
        if self.release_warning is not None:
            self.disarm("Input release failed; press F8 after cleanup succeeds")
            return
        self._clear_gestures()
        self._require_pinch_release = True
        self.message = message

    def interrupt(self, message: str) -> None:
        """Public: let go of anything held and require a fresh pinch (used when the panel is folded)."""
        self._interrupt_gestures(message)

    def set_preferred_hand(self, value: str) -> None:
        value = (value or "").lower()
        if value not in {"right", "left", "any"} or value == self.preferred_hand:
            return
        self.preferred_hand = value
        self._interrupt_gestures(f"Hand: {value}")

    def set_smoothing(self, name: str) -> None:
        if name not in SMOOTHING_PRESETS or name == self.smoothing_name:
            return
        min_cutoff, beta = SMOOTHING_PRESETS[name]
        self._filter = OneEuro2D(min_cutoff=min_cutoff, beta=beta)
        self.smoothing_name = name
        self._interrupt_gestures(f"Smoothing: {name}")

    def adjust_box(self, delta: float) -> None:
        """Grow or shrink the active box. A smaller box means less arm travel."""
        self.box_width = min(0.9, max(0.3, round(self.box_width + delta, 3)))
        if self.armed:
            self._safe_release_all()
            if self.release_warning is not None:
                self.disarm("Input release failed; press F8 after cleanup succeeds")
                return
            self._clear_gestures()
            self._require_pinch_release = True  # a pinch still held must not press at the new scale
        else:
            self._reset_cursor_state()
        self.message = f"Box width {self.box_width:.2f}"

    # ----- arming -------------------------------------------------------------

    def arm(self) -> None:
        if self.release_warning is not None:
            self._safe_release_all()
            if self.release_warning is not None:
                self.mode = "INPUT RELEASE ERROR"
                self.message = "Cannot arm until held input releases; restart if needed"
                return
        self._clear_gestures()
        self._require_pinch_release = True  # every arm requires a newly accepted open hand
        self.feedback.last_failure = None
        self.armed = True
        self.mode = "ARMED · OPEN FIRST"
        self.message = "Open pinch first; F9 disarms; Esc quits"

    def toggle(self) -> None:
        if self.armed:
            self.disarm("Disarmed by F8")
        else:
            self.arm()

    def disarm(self, reason: str = "Disarmed") -> None:
        require_open = (self._require_pinch_release or self._pinch_started_at is not None
                        or self._button_down is not None or self._zoom_active)
        self.armed = False  # fail closed logically even if cleanup blocks
        self._safe_release_all()
        self.mode = "DISARMED"
        self.message = reason
        self._clear_gestures()
        self._require_pinch_release = require_open

    # ----- per-frame update ---------------------------------------------------

    def update(self, hands: Sequence[HandData], now: float, *, sample_time: float | None = None) -> None:
        try:
            self._update(hands, now, sample_time=sample_time)
        except Exception:
            self.disarm("Action failed; input released; press F8 to rearm")
            raise

    def _update(self, hands: Sequence[HandData], now: float, *, sample_time: float | None = None) -> None:
        """Consume the newest hand result; all desktop actions stay on this thread."""
        if not self.armed:
            return
        self._sample_time = now if sample_time is None else sample_time
        if not hands:
            was_zooming = self._zoom_active
            was_holding = (
                self._button_down is not None or self._pinch_started_at is not None or was_zooming
            )
            self._safe_release_all()
            # Record even a no-hand capture as consumed, after releasing first.
            if (sample_time is not None and isfinite(sample_time) and isfinite(now)
                    and 0 <= now - sample_time <= MAX_RESULT_AGE):
                self._last_sample_time = max(self._last_sample_time, sample_time)
            if was_holding and self.release_warning is None:
                self.disarm("Selected hand lost; press F8 to rearm")
                return
            if self.release_warning is not None:
                # Fail closed: do not process returning hand data while an owned
                # desktop input may still be held. F8 retries cleanup before arming.
                self.disarm("Input release failed; press F8 after cleanup succeeds")
                return
            self._button_down = None
            self._pinch_started_at = None
            self._last_pinch_at = None
            self._candidate_button = None
            self._scroll_y = None
            self._scroll_wheel.reset()
            self._require_pinch_release = True  # returning hands must open before any new pinch
            self._zoom_active = False
            self._zoom_distance = None
            self._zoom_wheel.reset()
            self._pinch_states.clear()
            self._reset_cursor_state()
            if self._lost_hand_since is None:
                self._lost_hand_since = now
            limit = self.lost_hand_disarm_seconds
            if limit is None:
                self.mode = "ARMED · NO HAND"
                self.message = "No hand visible; input released. F9 disarms"
            else:
                self.mode = "TRACKING LOST · releasing"
                self.message = "Keep a hand visible; tracking loss disarms"
                if now - self._lost_hand_since >= limit:
                    self.disarm("Tracking lost; press F8 to rearm")
            return

        # No-hand cleanup above never waits for timestamp/pose validation. For hand
        # actions, an explicit capture must be new, finite and fresh in the same
        # monotonic clock domain. Reuse cannot advance dwell or generate movement.
        if sample_time is not None:
            if (not isfinite(sample_time) or not isfinite(now)
                    or not 0 <= now - sample_time <= MAX_RESULT_AGE
                    or sample_time <= self._last_sample_time):
                self.disarm("Stale or reused sample; press F8 to rearm")
                return
            self._last_sample_time = sample_time
        self._lost_hand_since = None
        labels = [hand.label for hand in hands]
        if self._zoom_active and not self._zoom_labels.issubset(labels):
            self.disarm("Zoom hand lost; press F8 to rearm")
            return
        if len(set(labels)) != len(labels):
            self.disarm("Ambiguous hand tracking; press F8 to rearm")
            return
        if self._selected_label is not None and self._selected_label not in labels:
            holding = (
                self._button_down is not None
                or self._pinch_started_at is not None
                or self._zoom_active
            )
            if holding:
                # Never hand a held button or pending pinch to a different hand.
                self.disarm("Selected hand changed; press F8 to rearm")
                return
            # Nothing is held, so switching hands is harmless: pick again (right preferred).
            self._selected_label = None
            self._reset_cursor_state()
            self._require_pinch_release = True  # the new hand must open any pinch before it can press

        states: dict[str, tuple[bool, bool]] = {}
        for hand in hands:
            previous = self._pinch_states.get(hand.label, (False, False))
            left_pinched = update_pinch(pinch_ratio(hand.points, 8, hand.aspect), previous[0])
            right_pinched = update_pinch(pinch_ratio(hand.points, 12, hand.aspect), previous[1])
            states[hand.label] = (left_pinched, right_pinched)
        self._pinch_states = states

        zoom_hands = [hand for hand in hands if states[hand.label][0]]
        may_enter_zoom = (
            len(zoom_hands) >= 2
            and self._button_down is None
            and (
                self._pinch_started_at is None
                or now - self._pinch_started_at < self.PINCH_DWELL_SECONDS
            )
        )
        if (may_enter_zoom and not self._require_pinch_release) or (self._zoom_active and len(zoom_hands) >= 2):
            self._update_zoom(zoom_hands, now)
            return
        if self._zoom_active:
            self._zoom_active = False
            self._zoom_distance = None
            self._zoom_wheel.reset()
            self._pinch_started_at = None
            self._last_pinch_at = None
            self._candidate_button = None
            self._scroll_y = None
            self._scroll_wheel.reset()
            self._require_pinch_release = True
            self._safe_release_all()
            if self.release_warning is not None:
                self.disarm("Input release failed; press F8 after cleanup succeeds")
                return
            self.mode = "ZOOM · RELEASE PINCH"
            self.message = "Open both pinches before another gesture"
            return

        if self._require_pinch_release:
            if any(left or right for left, right in states.values()):
                self._scroll_y = None
                self._scroll_wheel.reset()
                self.mode = "OPEN PINCH FIRST"
                self.message = "Open all pinches before another gesture"
                return
            self._require_pinch_release = False

        hand = self._choose_hand(hands)
        left_pinched, right_pinched = states[hand.label]
        if left_pinched and right_pinched:
            self._finish_pending_pinch(click_if_short=False)
            self._require_pinch_release = True
            self._scroll_y = None
            self._scroll_wheel.reset()
            self.mode = "AMBIGUOUS PINCH"
            self.message = "Open pinch before choosing a button"
            return
        if left_pinched:
            self._handle_pinch(hand, "left", now)
            return
        if right_pinched:
            self._handle_pinch(hand, "right", now)
            return

        # Opening just after dwell must not drop a well-sampled short pinch.
        # Only a recent pre-dwell pinched observation can bridge that boundary;
        # an old start followed by open after a stall remains cancellation.
        elapsed = None if self._pinch_started_at is None else now - self._pinch_started_at
        recent_pending = (
            self._last_pinch_at is not None and self._pinch_started_at is not None
            and 0 <= now - self._last_pinch_at <= self.PINCH_OPEN_GRACE_SECONDS + 1e-9
            and self._last_pinch_at - self._pinch_started_at < self.PINCH_DWELL_SECONDS
            and elapsed <= self.PINCH_DWELL_SECONDS + self.PINCH_OPEN_GRACE_SECONDS + 1e-9
        )
        self._finish_pending_pinch(click_if_short=(
            elapsed is not None and 0 <= elapsed
            and (elapsed < self.PINCH_DWELL_SECONDS or recent_pending)
        ))
        gesture = classify_hand(hand.points, False, previous=self._pose)
        self._pose = gesture
        if gesture == "scroll":
            self._update_scroll(hand)
            return
        self._scroll_y = None
        self._scroll_wheel.reset()
        if gesture == "point":
            self._move_cursor(hand, now)
            self.mode = "POINTER"
            self.message = "Index points · pinch to click/drag"
        else:
            self.mode = "ARMED · READY"
            self.message = "Point, pinch, V-scroll, or two-hand zoom"

    def _choose_hand(self, hands: Sequence[HandData]) -> HandData:
        if self._selected_label is not None:
            for hand in hands:
                if hand.label == self._selected_label:
                    return hand
        chosen = hands[0]
        if self.preferred_hand in {"left", "right"}:
            for hand in hands:
                if hand.label.lower() == self.preferred_hand:
                    chosen = hand
                    break
        self._selected_label = chosen.label
        return chosen

    # ----- cursor: touch-style pointing ---------------------------------------

    def _move_cursor(self, hand: HandData, now: float) -> None:
        """Pointing: the index fingertip inside the active box maps to the target."""
        raw = self.box.unit(hand.points[8].x, hand.points[8].y)
        uv = self._filter.update(raw, self._sample_time if self._sample_time is not None else now)
        self._emit_uv(uv)

    def _emit_uv(self, uv: tuple[float, float], force: bool = False) -> None:
        x, y = self.target.point(uv[0], uv[1], self.EDGE_INSET)
        self.last_uv = uv
        self.last_cursor = (x, y)
        previous = self._last_emitted_cursor
        moved_enough = previous is None or abs(x - previous[0]) >= 2 or abs(y - previous[1]) >= 2
        if moved_enough or (force and previous != (x, y)):
            self.sink.move_to(x, y)
            self._last_emitted_cursor = (x, y)

    def _begin_pinch(self, hand: HandData, now: float) -> None:
        """Freeze the cursor where the user aimed, not where the closing fingers drifted."""
        anchor = self.last_uv
        if anchor is None:
            anchor = self.box.unit(hand.points[8].x, hand.points[8].y)
        self._filter.reset(anchor, self._sample_time if self._sample_time is not None else now)
        self._emit_uv(anchor, force=True)
        self._rebase(hand, anchor)

    def _rebase(self, hand: HandData, anchor: tuple[float, float] | None = None) -> None:
        """Measure further hand displacement from the index knuckle, which stays put as
        the fingers pinch, starting from the current cursor."""
        if anchor is None:
            anchor = self.last_uv
        if anchor is None:
            anchor = self.box.unit(hand.points[8].x, hand.points[8].y)
        self._anchor_uv = anchor
        self._ref_uv = self.box.unit_free(hand.points[5].x, hand.points[5].y)

    def _drag_cursor(self, hand: HandData, now: float) -> None:
        if self._anchor_uv is None or self._ref_uv is None:
            self._rebase(hand)
        assert self._anchor_uv is not None and self._ref_uv is not None
        ref = self.box.unit_free(hand.points[5].x, hand.points[5].y)
        target = (
            min(1.0, max(0.0, self._anchor_uv[0] + ref[0] - self._ref_uv[0])),
            min(1.0, max(0.0, self._anchor_uv[1] + ref[1] - self._ref_uv[1])),
        )
        self._emit_uv(self._filter.update(target, self._sample_time if self._sample_time is not None else now))

    def _handle_pinch(self, hand: HandData, button: str, now: float) -> None:
        self._scroll_y = None
        self._scroll_wheel.reset()
        if self._pinch_started_at is None:
            self._begin_pinch(hand, now)
            self._pinch_started_at = now
            self._candidate_button = button
        elif self._candidate_button != button:
            # Changing pinch type mid-gesture releases rather than generating a click.
            self._finish_pending_pinch(click_if_short=False)
            self._require_pinch_release = True
            self.mode = "PINCH CHANGED: OPEN FIRST"
            self.message = "Open pinch before choosing a button"
            return
        self._last_pinch_at = now
        if self._button_down is None and now - self._pinch_started_at >= self.PINCH_DWELL_SECONDS:
            self.sink.press(button)
            self._button_down = button
            self._rebase(hand)  # drag displacement counts from the press
        elif self._button_down is not None:
            self._drag_cursor(hand, now)
        self.mode = "DRAG · LEFT" if button == "left" and self._button_down else (
            "DRAG · RIGHT" if button == "right" and self._button_down else f"PINCH · {button.upper()}"
        )
        self.message = "Release pinch to finish"

    def _finish_pending_pinch(self, click_if_short: bool) -> None:
        if self._button_down is not None:
            self.sink.release(self._button_down)
        elif click_if_short and self._candidate_button is not None:
            self.sink.click(self._candidate_button)
        self._button_down = None
        self._pinch_started_at = None
        self._last_pinch_at = None
        self._candidate_button = None

    # ----- scroll and zoom ----------------------------------------------------

    def _update_scroll(self, hand: HandData) -> None:
        current_y = palm_center_y(hand.points)
        if self._scroll_y is not None:
            amount = self._scroll_wheel.step((self._scroll_y - current_y) * self.SCROLL_GAIN)
            if amount:
                self.sink.scroll(amount)
        self._scroll_y = current_y
        self.mode = "SCROLL"
        self.message = "Two fingers up · move hand vertically"

    def _update_zoom(self, hands: Sequence[HandData], now: float) -> None:
        distance = two_hand_pinch_distance(hands[0].points, hands[1].points, hands[0].aspect)
        if not self._zoom_active:
            self._scroll_y = None
            self._scroll_wheel.reset()
            self._zoom_wheel.reset()
            # Zoom may only enter before a single-hand pinch has pressed a button.
            self._finish_pending_pinch(click_if_short=False)
            self._zoom_active = True
            self._zoom_labels = {hand.label for hand in hands}
            self._zoom_distance = distance
        elif self._zoom_distance is not None:
            amount = self._zoom_wheel.step((distance - self._zoom_distance) * self.ZOOM_GAIN)
            if amount:
                self.sink.zoom(amount)
            self._zoom_distance = distance
        self.mode = "ZOOM · SPREAD/PINCH"
        self.message = "Spread = zoom in · bring hands together = zoom out"

    # ----- cleanup ------------------------------------------------------------

    def _safe_release_all(self) -> None:
        try:
            self.sink.release_all()
            self.release_warning = None
        except Exception as exc:  # keep a warning visible and retry on later cleanup
            self.release_warning = f"Input release failed: {type(exc).__name__}: {exc}"

    def _reset_cursor_state(self) -> None:
        self._filter.reset()
        self._pose = "idle"
        self._scroll_y = None
        self._scroll_wheel.reset()
        self._zoom_wheel.reset()
        self._anchor_uv = None
        self._ref_uv = None
        self.last_cursor = None
        self.last_uv = None
        self._last_emitted_cursor = None

    def _clear_gestures(self) -> None:
        self._reset_cursor_state()
        self._selected_label = None
        self._pinch_states.clear()
        self._pinch_started_at = None
        self._last_pinch_at = None
        self._candidate_button = None
        self._button_down = None
        self._scroll_y = None
        self._scroll_wheel.reset()
        self._zoom_active = False
        self._zoom_labels.clear()
        self._zoom_distance = None
        self._zoom_wheel.reset()
        self._require_pinch_release = False
        self._lost_hand_since = None
