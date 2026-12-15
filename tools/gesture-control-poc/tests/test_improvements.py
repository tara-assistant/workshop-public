import unittest
from unittest.mock import Mock

from gesture_control.controller import GestureController
from gesture_control.desktop import FractionalWheel, PyAutoGuiSink
from gesture_control.diagnostics import Meter
from gesture_control.geometry import HandData, Point, ScreenRect
from tests.test_controller import RecordingSink, hand
from tests.synthetic_traces import report


class ImprovementTests(unittest.TestCase):
    def make(self, sink=None):
        sink = sink or RecordingSink()
        c = GestureController(sink, 3440, 1440)
        c.arm()
        c.update([hand()], -1.0)  # explicit open-first precondition
        return c, sink

    def test_original_alternating_noise_and_clean_ramp_comparison(self):
        data = report()
        for hz in ('30', '60'):
            before, after = (data['high_filter'][hz][key] for key in ('before', 'after'))
            self.assertLess(after['rest_peak_to_peak_px_3440'], before['rest_peak_to_peak_px_3440'])
            self.assertLess(after['ramp_equivalent_lag_ms'], before['ramp_equivalent_lag_ms'])
            self.assertLessEqual(after['step_t90_ms'], before['step_t90_ms'])
        self.assertEqual(data['pose_threshold_flicker']['after']['mode_transitions'], 0)
        self.assertEqual(data['moving_pinch_anchor']['after_pinch_jump_px'], 0)

    def test_two_short_pinches_emit_exactly_two_normal_clicks_at_same_target(self):
        c, sink = self.make()
        c.update([hand()], 0)
        for t in (0.1, 0.3):
            c.update([hand(pose='pinch')], t)
            c.update([hand()], t+0.06)
        self.assertEqual([e for e in sink.events if e[0] != 'move'], [('click', 'left'), ('click', 'left')])
        self.assertEqual(len(set(e[1:] for e in sink.events if e[0] == 'move')), 1)
        self.assertIn('click left returned', c.feedback.last_action)
        self.assertEqual([e[1] for e in c.feedback.events].count('click'), 2)

    def test_long_drag_release_never_adds_click_and_loss_disarms_immediately(self):
        c, sink = self.make()
        for t in (0, .23, 1, 5):
            c.update([hand(pose='pinch', x=.5+t*.01)], t)
        c.update([hand()], 5.01)
        self.assertEqual([e for e in sink.events if e[0] in ('click', 'press', 'release')],
                         [('press', 'left'), ('release', 'left')])
        c.update([hand(pose='pinch')], 6)
        c.update([], 6.001)
        self.assertFalse(c.armed)
        self.assertEqual(sink.events[-1], ('release_all',))

    def test_missing_held_samples_does_not_convert_long_pinch_into_click(self):
        c, sink = self.make()
        c.update([hand(pose='pinch')], 0)
        c.update([hand()], .3)
        self.assertFalse(any(e[0] in ('click', 'press') for e in sink.events))

    def test_button_switch_releases_and_requires_open_without_opposite_click(self):
        c, sink = self.make()
        points = list(hand().points)
        points[4] = points[12]
        right = HandData('Left', tuple(points))
        for t in (0, .23):
            c.update([hand(pose='pinch')], t)
        c.update([right], .25)
        c.update([hand()], .30)
        self.assertEqual([e for e in sink.events if e[0] in ('press', 'release', 'click')],
                         [('press', 'left'), ('release', 'left')])

    def test_ambiguous_pinch_cannot_emit_click(self):
        c, sink = self.make()
        points = list(hand(pose='pinch').points)
        points[12] = points[8]
        c.update([HandData('Left', tuple(points))], 0)
        c.update([hand()], .1)
        self.assertFalse(any(e[0] in ('press', 'click') for e in sink.events))

    def test_pinch_ratio_hysteresis_does_not_chatter_or_delay_hand_loss(self):
        from gesture_control.geometry import update_pinch
        state = False
        states = []
        for ratio in (.29, .31, .29, .40, .47, .49):
            state = update_pinch(ratio, state)
            states.append(state)
        self.assertEqual(states, [True]*5 + [False])
        c, sink = self.make()
        c.update([hand(pose='pinch')], 0)
        c.update([], .001)
        self.assertFalse(c.armed)
        self.assertFalse(any(e[0] in ('press', 'click') for e in sink.events))

    def test_right_click_and_drag_do_not_generate_left_clicks(self):
        c, sink = self.make()
        pts = list(hand().points)
        pts[4] = pts[12]
        right = HandData('Left', tuple(pts))
        c.update([right], 0)
        c.update([hand()], .1)
        c.update([right], 1)
        c.update([right], 1.3)
        c.update([hand()], 2)
        self.assertEqual([e for e in sink.events if e[0] in ('click', 'press', 'release')],
                         [('click', 'right'), ('press', 'right'), ('release', 'right')])

    def test_fractional_wheel_reversal_caps_and_no_backlog_at_rest(self):
        for cap in (3, 4):
            wheel = FractionalWheel(cap)
            self.assertEqual(wheel.step(.8), 0)
            self.assertEqual(wheel.step(-.8), 0)
            self.assertEqual(wheel.step(-.3), -1)
            self.assertEqual(wheel.step(100), cap)
            self.assertEqual(wheel.step(0), 0)
            wheel.step(.8)
            wheel.reset()
            self.assertEqual(wheel.step(.3), 0)

    def test_slow_scroll_accumulates_and_resets_on_pose_settings_hand_loss(self):
        c, sink = self.make()
        for i in range(51):
            c.update([hand(pose='scroll', y_shift=-.002*i)], i/30)
        self.assertEqual(sum(e[1] for e in sink.events if e[0] == 'scroll'), 10)
        for reset in (lambda: c.update([hand()], 2), lambda: c.set_smoothing('high'),
                      lambda: c.update([], 3), lambda: c.disarm()):
            c._scroll_wheel.step(.8)
            reset()
            self.assertEqual(c._scroll_wheel.remainder, 0)

    def test_zoom_accumulates_without_clicks_and_hand_loss_disarms(self):
        c, sink = self.make()
        for i in range(51):
            c.update([hand('Left', x=.25, pose='pinch'), hand('Right', x=.65+.002*i, pose='pinch')], i/30)
        self.assertEqual(sum(e[1] for e in sink.events if e[0] == 'zoom'), 6)
        self.assertFalse(any(e[0] in ('click', 'press') for e in sink.events))
        c.update([hand('Left', pose='pinch')], 2)
        self.assertFalse(c.armed)
        self.assertEqual(c._zoom_wheel.remainder, 0)

    def test_settings_require_fresh_two_hand_pinch_too(self):
        c, sink = self.make()
        c.set_smoothing('high')
        for i in range(20):
            c.update([hand('Left', x=.2, pose='pinch'), hand('Right', x=.6+i*.005, pose='pinch')], i/30)
        self.assertFalse(any(e[0] in ('click', 'press', 'zoom') for e in sink.events))

    def test_sample_timestamp_controls_filter_but_monotonic_clock_controls_dwell(self):
        a, _ = self.make()
        b, _ = self.make()
        for i in range(20):
            h = hand(x=.3+i*.005)
            a.update([h], i/30, sample_time=i/30)
            b.update([h], i/30 + (.01 if i%2 else .03), sample_time=i/30)
            self.assertEqual(a.last_cursor, b.last_cursor)
        b.update([hand(pose='pinch')], 10, sample_time=9.98)
        b.update([hand(pose='pinch')], 10.23, sample_time=10.0)
        self.assertEqual(b._button_down, 'left')

    def test_action_failure_disarms_and_persists_failure_feedback(self):
        sink = RecordingSink()
        sink.click = Mock(side_effect=RuntimeError('synthetic click failure'))
        c, _ = self.make(sink)
        c.update([hand(pose='pinch')], 0)
        with self.assertRaises(RuntimeError):
            c.update([hand()], .1)
        self.assertFalse(c.armed)
        self.assertIn('click left FAILED', c.feedback.last_failure)
        self.assertEqual(sink.events[-1], ('release_all',))

    def test_bounds_on_both_monitor_origins(self):
        for rect in (ScreenRect(0, 0, 3440, 1440), ScreenRect(-1920, -200, 1920, 1080)):
            c, sink = self.make()
            c.set_target(rect)
            sink.events.clear()  # bounds below apply to the newly selected target
            for i, (x, y) in enumerate(((-5, -5), (5, 5), (-5, 5), (5, -5))):
                c._emit_uv((x, y))
            for e in sink.events:
                if e[0] == 'move':
                    self.assertTrue(rect.left+2 <= e[1] <= rect.left+rect.width-3)
                    self.assertTrue(rect.top+2 <= e[2] <= rect.top+rect.height-3)

    def test_meter_stage_semantics_bounded_storage_and_age(self):
        m = Meter()
        for i in range(600):
            m.camera_frame(i/30, i*2)
            m.loop_tick(i/100)
            m.observe(i*3, i, i+.04, i+.06, i%2 == 0)
            m.result(i, i+.04, i+.06, (i+.01, i+.02, i+.025, i+.035))
        for values in m.samples.values():
            self.assertEqual(len(values), 256)
        snap = m.snapshot(600)
        self.assertAlmostEqual(snap['p50_p95_ms']['inference'][0], 10)
        self.assertAlmostEqual(snap['p50_p95_ms']['queue_start'][1], 10)
        self.assertEqual(snap['camera_skipped_before_loop'], 599)
        self.assertEqual(snap['sequence_gaps_to_result'], 1198)
        self.assertEqual(snap['stale_results'], 300)
        self.assertAlmostEqual(snap['current_read_age_ms'], 1000)
        self.assertAlmostEqual(snap['current_completion_age_ms'], 960)
        m.observe(1797, 599, 599.04, 600, False)
        self.assertEqual(m.result_seen, 600)  # repeated poll is not a new result

    def test_meter_tail_and_feedback_buffers_are_bounded(self):
        m = Meter()
        for value in [0.01]*94 + [0.1]*6:
            m.add('inference', value)
        self.assertEqual(m.percentiles('inference'), (10, 100))
        c, _ = self.make()
        for i in range(100):
            c._emit_uv((i/100, .5))
        self.assertEqual(len(c.feedback.events), 64)

    def test_stale_result_is_in_stage_tail_but_never_in_apply_distribution(self):
        m = Meter()
        m.observe(1, 1, 2, 2.1, False, (1.01, 1.02, 1.03, 1.99))
        self.assertAlmostEqual(m.percentiles('inference')[1], 960)
        self.assertEqual(m.percentiles('result_age'), (1000, 1000))
        self.assertEqual(m.percentiles('read_apply'), (None, None))
        m.observe(1, 1, 2, 2.2, False, (1.01, 1.02, 1.03, 1.99))
        self.assertEqual(len(m.samples['inference']), 1)


class AdapterFailureTests(unittest.TestCase):
    def make(self):
        sink = PyAutoGuiSink.__new__(PyAutoGuiSink)
        sink._pg = Mock()
        sink._pg.FAILSAFE = True
        sink._buttons_down = set()
        sink._ctrl_down = False
        return sink

    def test_normal_click_is_exactly_one_down_up_pair(self):
        sink = self.make()
        sink.click('left')
        self.assertEqual([c[0] for c in sink._pg.method_calls], ['mouseDown', 'mouseUp'])
        self.assertFalse(sink._buttons_down)

    def test_press_exception_still_owns_button_for_emergency_release(self):
        sink = self.make()
        sink._pg.mouseDown.side_effect = RuntimeError('partially delivered down')
        with self.assertRaises(RuntimeError):
            sink.click('left')
        self.assertEqual(sink._buttons_down, {'left'})
        sink.release_all()
        sink._pg.mouseUp.assert_called_once_with(button='left')
        self.assertTrue(sink._pg.FAILSAFE)

    def test_ctrl_keydown_or_wheel_exception_always_attempts_ctrl_cleanup(self):
        for failing_method in ('keyDown', 'scroll'):
            sink = self.make()
            getattr(sink._pg, failing_method).side_effect = RuntimeError('synthetic failure')
            with self.assertRaises(RuntimeError):
                sink.zoom(1)
            sink._pg.keyUp.assert_called_once_with('ctrl')
            self.assertFalse(sink._ctrl_down)
            self.assertTrue(sink._pg.FAILSAFE)

    def test_failed_ctrl_release_retains_ownership_and_blocks_rearm(self):
        sink = self.make()
        sink._pg.keyUp.side_effect = RuntimeError('persistent release failure')
        c = GestureController(sink, 1000, 800)
        c.arm()
        with self.assertRaises(RuntimeError):
            c.sink.zoom(1)
        c.disarm()
        c.arm()
        self.assertFalse(c.armed)
        self.assertTrue(sink._ctrl_down)
        self.assertIsNotNone(c.release_warning)
