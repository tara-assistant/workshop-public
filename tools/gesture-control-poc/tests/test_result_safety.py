"""Adversarial traces use only fake sinks, clocks and cv2. No OS input."""
import threading
import unittest
from unittest.mock import Mock, patch

from gesture_control.controller import GestureController
from gesture_control.desktop import FractionalWheel
from gesture_control.results import ResultGate
from tests.test_controller import RecordingSink, hand
from tests import test_improvements as improvements


class ResultSafetyTests(unittest.TestCase):
    def test_gate_rejects_duplicate_out_of_order_and_same_capture_with_new_sequence(self):
        gate = ResultGate()
        self.assertTrue(gate.accept(10, 1, 1.01, 1.02))
        for args in ((10, 1.02, 1.03, 1.04), (9, 1.02, 1.03, 1.04),
                     (11, 1, 1.04, 1.05), (12, .99, 1.04, 1.05)):
            self.assertFalse(gate.accept(*args))
        self.assertTrue(gate.accept(13, 1.05, 1.06, 1.07))

    def test_capture_barrier_rejects_delayed_work_across_multiple_commands(self):
        gate = ResultGate()
        gate.invalidate(1)  # F9
        gate.invalidate(1.1)  # F8
        for seq, captured in enumerate((.9, 1, 1.05, 1.1)):
            self.assertFalse(gate.accept(seq, captured, 1.11, 1.12))
        self.assertTrue(gate.accept(4, 1.11, 1.12, 1.13))
        gate.invalidate(1.14)  # settings
        self.assertFalse(gate.accept(5, 1.13, 1.15, 1.16))
        self.assertTrue(gate.accept(6, 1.15, 1.16, 1.17))

    def test_stale_future_invalid_and_reordered_timestamps_never_pass(self):
        for captured, completed, now in ((0, .01, 1), (2, 2, 1), (.9, 1.1, 1),
                                         (1, .9, 1.1), (float('nan'), 1, 1),
                                         (1, float('inf'), 1), (1, 1, float('nan'))):
            gate = ResultGate()
            self.assertFalse(gate.accept(1, captured, completed, now))

    def test_rejected_result_cannot_be_retried_to_advance_dwell(self):
        sink = RecordingSink()
        c = GestureController(sink, 1000, 800)
        c.arm()
        c.update([hand()], -1.0)  # fresh open after first arm
        c.update([hand(pose='pinch')], 1, sample_time=.99)
        c.update([hand(pose='pinch')], 1.3, sample_time=.99)
        self.assertFalse(c.armed)
        self.assertFalse(any(e[0] in ('press', 'click') for e in sink.events))
        c.arm()
        c.update([hand()], 1.31, sample_time=.99)
        self.assertFalse(c.armed)  # sample watermark survives arm/disarm

    def test_invalid_capture_does_not_delay_hand_loss_cleanup(self):
        sink = RecordingSink()
        c = GestureController(sink, 1000, 800)
        c.arm()
        c.update([hand()], -1.0)  # fresh open after first arm
        c.update([hand(pose='pinch')], 1, sample_time=.99)
        c.update([hand(pose='pinch')], 1.23, sample_time=1.22)
        c.update([], 1.231, sample_time=float('nan'))
        self.assertFalse(c.armed)
        self.assertEqual(sink.events[-1], ('release_all',))

    def test_no_hand_capture_cannot_be_reused_as_open_hand_after_rearm(self):
        c = GestureController(RecordingSink(), 1000, 800)
        c.arm()
        c.update([hand()], -1.0)  # fresh open after first arm
        c.update([hand(pose='pinch')], 1, sample_time=.99)
        c.update([], 1.01, sample_time=1)
        c.arm()
        c.update([hand()], 1.02, sample_time=1)
        self.assertFalse(c.armed)

    def test_returning_pinched_hand_must_open_even_after_f8(self):
        for interrupt in ('loss', 'F9', 'settings'):
            with self.subTest(interrupt=interrupt):
                sink = RecordingSink()
                c = GestureController(sink, 1000, 800)
                c.arm()
                c.update([hand()], -1.0)  # fresh open after first arm
                c.update([hand(pose='pinch')], 0)
                c.update([hand(pose='pinch')], .23)
                if interrupt == 'loss':
                    c.update([], .24)
                elif interrupt == 'F9':
                    c.disarm('F9')
                else:
                    c.set_smoothing('high')
                    c.disarm('F9')
                c.arm()
                sink.events.clear()
                for t in (.3, .6, 1):
                    c.update([hand(pose='pinch')], t)
                self.assertFalse(any(e[0] in ('press', 'click') for e in sink.events))
                c.update([hand()], 1.1)
                c.update([hand(pose='pinch')], 1.2)
                c.update([hand(pose='pinch')], 1.45)
                self.assertEqual([e for e in sink.events if e[0] == 'press'], [('press', 'left')])

    def test_signed_wheel_totals_reversals_and_caps_do_not_queue_output(self):
        for cap in (3, 4):
            for sign in (-1, 1):
                wheel = FractionalWheel(cap)
                self.assertEqual(sum(wheel.step(sign*.12) for _ in range(50)), sign*6)
                wheel.step(sign*.7)
                self.assertEqual(wheel.step(-sign*.7), 0)
                self.assertEqual(wheel.step(-sign*.3), -sign)
                self.assertEqual(wheel.step(sign*1000.25), sign*cap)
                self.assertEqual(sum(wheel.step(0) for _ in range(100)), 0)

    def test_both_residuals_reset_for_every_settings_disarm_and_loss_boundary(self):
        operations = (
            lambda c: c.set_smoothing('high'), lambda c: c.set_preferred_hand('left'),
            lambda c: c.adjust_box(.05), lambda c: c.set_target(c.target),
            lambda c: c.interrupt('layout'), lambda c: c.disarm(),
            lambda c: c.update([], 1))
        for operation in operations:
            for sign in (-1, 1):
                c = GestureController(RecordingSink(), 1000, 800)
                c.arm()
                c.update([hand()], -1.0)  # fresh open after first arm
                c._scroll_wheel.step(sign*.8)
                c._zoom_wheel.step(sign*.8)
                operation(c)
                self.assertEqual((c._scroll_wheel.remainder, c._zoom_wheel.remainder), (0, 0))

    def test_zoom_to_point_and_scroll_to_pinch_discard_residuals(self):
        c = GestureController(RecordingSink(), 1000, 800)
        c.arm()
        c.update([hand()], -1.0)  # fresh open after first arm
        c.update([hand(pose='scroll')], 0)
        c.update([hand(pose='scroll', y_shift=-.008)], .03)
        self.assertNotEqual(c._scroll_wheel.remainder, 0)
        c.update([hand(pose='pinch')], .04)
        self.assertEqual(c._scroll_wheel.remainder, 0)
        c.update([hand('Left', x=.2, pose='pinch'), hand('Right', x=.6, pose='pinch')], .05)
        c.update([hand('Left', x=.2, pose='pinch'), hand('Right', x=.61, pose='pinch')], .06)
        self.assertNotEqual(c._zoom_wheel.remainder, 0)
        c.update([hand('Left'), hand('Right')], .07)
        self.assertEqual(c._zoom_wheel.remainder, 0)


class PhysicalSequenceTests(unittest.TestCase):
    def make(self):
        # __new__ bypasses any real pyautogui import; every native call is a Mock.
        return improvements.AdapterFailureTests().make()

    def test_double_tap_is_exactly_two_down_up_sequences_and_drag_one_pair(self):
        for gesture in ('double', 'drag'):
            sink = self.make()
            c = GestureController(sink, 1000, 800)
            c.arm()
            c.update([hand()], -1.0)  # fresh open after first arm
            c.update([hand()], 0)
            if gesture == 'double':
                for t in (.1, .3):
                    c.update([hand(pose='pinch')], t)
                    c.update([hand()], t+.06)
                expected = ['mouseDown', 'mouseUp']*2
            else:
                for t, x in ((.1, .5), (.34, .5), (.5, .55), (.7, .6)):
                    c.update([hand(pose='pinch', x=x)], t)
                c.update([hand()], .8)
                expected = ['mouseDown', 'mouseUp']
            calls = [call[0] for call in sink._pg.method_calls]
            self.assertEqual([name for name in calls if name in ('mouseDown', 'mouseUp', 'click', 'doubleClick')], expected)
            if gesture == 'drag':
                start, end = calls.index('mouseDown'), calls.index('mouseUp')
                self.assertIn('moveTo', calls[start+1:end])

    def test_partial_or_failed_down_up_fail_closed_and_retry_only_owned_up(self):
        for method in ('mouseDown', 'mouseUp'):
            for persistent in (False, True):
                with self.subTest(method=method, persistent=persistent):
                    sink = self.make()
                    error = RuntimeError('possibly partially delivered native event')
                    getattr(sink._pg, method).side_effect = error if persistent else [error, None]
                    c = GestureController(sink, 1000, 800)
                    c.arm()
                    c.update([hand()], -1.0)  # fresh open after first arm
                    c.update([hand(pose='pinch')], 0)
                    with self.assertRaises(RuntimeError):
                        c.update([hand()], .1)
                    self.assertFalse(c.armed)
                    self.assertTrue(sink._pg.FAILSAFE)
                    self.assertEqual(sink._pg.mouseDown.call_count, 1)
                    # A down exception is conservatively owned even if the native
                    # event may already have arrived. Cleanup only retries up.
                    if method == 'mouseUp' and persistent:
                        self.assertEqual(sink._buttons_down, {'left'})
                        c.arm()
                        self.assertFalse(c.armed)
                        self.assertIsNotNone(c.release_warning)
                    else:
                        self.assertFalse(sink._buttons_down)

    def test_ctrl_and_wheel_failures_through_controller_disarm_and_block_failed_cleanup(self):
        for method in ('keyDown', 'scroll', 'keyUp'):
            sink = self.make()
            getattr(sink._pg, method).side_effect = RuntimeError('fake native failure')
            c = GestureController(sink, 1000, 800)
            c.arm()
            c.update([hand()], -1.0)  # fresh open after first arm
            c.update([hand('Left', x=.2, pose='pinch'), hand('Right', x=.6, pose='pinch')], 0)
            with self.assertRaises(RuntimeError):
                c.update([hand('Left', x=.2, pose='pinch'), hand('Right', x=.7, pose='pinch')], .1)
            self.assertFalse(c.armed)
            self.assertTrue(sink._pg.keyUp.called)
            self.assertTrue(sink._pg.FAILSAFE)
            self.assertEqual(sink._ctrl_down, method == 'keyUp')
            if method == 'keyUp':
                c.arm()
                self.assertFalse(c.armed)
                self.assertIsNotNone(c.release_warning)

    def test_blocked_release_has_no_completion_deadline_and_attempts_no_new_down(self):
        entered, unblock, finished = (threading.Event() for _ in range(3))
        sink = self.make()
        c = GestureController(sink, 1000, 800)
        c.arm()
        c.update([hand()], -1.0)  # fresh open after first arm
        c.update([hand(pose='pinch')], 0)
        c.update([hand(pose='pinch')], .23)
        def blocked_up(**kwargs):
            entered.set()
            if not unblock.wait(2):
                raise RuntimeError('test unblock timeout')
        sink._pg.mouseUp.side_effect = blocked_up
        def disarm():
            try:
                c.disarm('F9')
            finally:
                finished.set()
        thread = threading.Thread(target=disarm)
        thread.start()
        try:
            self.assertTrue(entered.wait(1))
            self.assertFalse(finished.is_set())
            self.assertFalse(c.armed)
            self.assertEqual(sink._pg.mouseDown.call_count, 1)
        finally:
            unblock.set()
            thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertTrue(finished.is_set())
        self.assertFalse(sink._buttons_down)
