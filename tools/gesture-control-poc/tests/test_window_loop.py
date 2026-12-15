import io
import sys
import time
import unittest
from contextlib import redirect_stdout, redirect_stderr
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

from tests.cv2_stub import install
install()  # no native cv2 in offline checks

from gesture_control.app import run
from gesture_control.geometry import ScreenRect
from gesture_control.monitors import Target
from tests.test_controller import hand


class FakeCamera:
    def __init__(self, *_args):
        self.sequence = 0
        self.frame = np.full((720, 1280, 3), 60, dtype=np.uint8)

    def latest(self):
        self.sequence += 1
        return self.frame, time.monotonic(), self.sequence, None

    def close(self):
        return True


class FakeWorker:
    error = None
    status = "fake"
    exit_code = None

    def __init__(self, *_args):
        self.submitted = []
        self.result = None

    def submit(self, frame, captured_at, sequence):
        self.submitted.append((frame.shape, sequence))
        self.result = (sequence, captured_at, time.monotonic(), [hand("Right")])
        return True

    def poll(self):
        return self.result

    def is_alive(self):
        return True

    def close(self):
        return True


class WindowLoopTests(unittest.TestCase):
    def run_loop(self, keys, extra_commands=(), visible=1, worker_class=FakeWorker, camera_class=FakeCamera):
        listener = Mock()
        listener.is_alive.return_value = True
        model_path = Mock()
        model_path.is_file.return_value = True
        fake_cv2 = Mock()
        fake_cv2.WINDOW_NORMAL = 0
        fake_cv2.WINDOW_KEEPRATIO = 0
        fake_cv2.WINDOW_GUI_NORMAL = 0x10
        fake_cv2.EVENT_LBUTTONUP = 4
        fake_cv2.WND_PROP_VISIBLE = 4
        fake_cv2.waitKey.side_effect = list(keys)
        fake_cv2.getWindowProperty.return_value = visible
        workers = []

        def make_worker(*args):
            workers.append(worker_class(*args))
            return workers[-1]

        def make_listener(commands):
            if callable(extra_commands):
                extra_commands(commands)
            else:
                for command in extra_commands:
                    commands.put(command)
            return listener

        args = SimpleNamespace(live=False, model=model_path, camera=0)
        with (
            patch.dict(sys.modules, {"cv2": fake_cv2}),
            patch("gesture_control.app.set_per_monitor_dpi_awareness", return_value="test"),
            patch("gesture_control.app.enumerate_monitors",
                  return_value=[Target("DISPLAY1", ScreenRect(0, 0, 1920, 1080), True)]),
            patch("gesture_control.app.CameraReader", camera_class),
            patch("gesture_control.app.LandmarkWorker", make_worker),
            patch("gesture_control.app._hotkey_listener", side_effect=make_listener),
            patch("gesture_control.app._timer_resolution"),
            redirect_stdout(io.StringIO()),
        ):
            result = run(args)
        return result, fake_cv2, workers[0]

    def test_loop_draws_one_window_and_exits_on_esc(self):
        result, cv2, worker = self.run_loop([0, 0, 0, 27])
        self.assertEqual(result, 0)
        shown = [call.args[1] for call in cv2.imshow.call_args_list]
        self.assertGreaterEqual(len(shown), 2)
        self.assertEqual(shown[0].shape[1], 224)  # collapsed: just the panel with a thumbnail
        self.assertEqual(shown[0].shape[2], 3)
        cv2.setMouseCallback.assert_called_once()
        cv2.resizeWindow.assert_called()
        # frames are shrunk before the detector sees them
        self.assertEqual(worker.submitted[0][0], (360, 640, 3))

    def test_toggle_video_command_widens_the_window(self):
        result, cv2, _ = self.run_loop([0, 0, 0, 27], extra_commands=["toggle_video"])
        self.assertEqual(result, 0)
        shown = [call.args[1] for call in cv2.imshow.call_args_list]
        self.assertGreater(shown[-1].shape[1], 224 + 600)

    def test_closing_the_window_stops_the_loop(self):
        # waitKey never says Esc; only the window-visible check can end this run
        with patch("gesture_control.app.time.monotonic", side_effect=self._clock()):
            result, cv2, _ = self.run_loop([0] * 400, visible=0)
        self.assertEqual(result, 0)
        self.assertTrue(cv2.getWindowProperty.called)

    def test_stale_camera_or_detector_disarms_without_applying_result(self):
        from gesture_control.controller import GestureController
        from tests.test_controller import RecordingSink
        for stale_source in ('camera', 'detector'):
            class StaleCamera(FakeCamera):
                def latest(self):
                    frame, captured, seq, error = super().latest()
                    return frame, captured-1 if stale_source == 'camera' else captured, seq, error

            class StaleWorker(FakeWorker):
                def submit(self, frame, captured_at, sequence):
                    super().submit(frame, captured_at, sequence)
                    if stale_source == 'detector':
                        self.result = (sequence, captured_at-1, time.monotonic()-1, [hand(pose='pinch')])
                    return True

            sink = RecordingSink()
            controller = GestureController(sink, 1920, 1080)
            with patch('gesture_control.app.GestureController', return_value=controller):
                result, _, _ = self.run_loop([0, 27], extra_commands=['toggle'],
                                            worker_class=StaleWorker, camera_class=StaleCamera)
            self.assertEqual(result, 0)
            self.assertFalse(controller.armed)
            self.assertFalse(any(e[0] in ('move', 'click', 'press') for e in sink.events))
            self.assertTrue(any(e[0] == 'release_all' for e in sink.events))

    def test_delayed_duplicate_and_reordered_results_cannot_cross_commands(self):
        from gesture_control.controller import GestureController
        from tests.test_controller import RecordingSink
        for commands in (('disarm', 'toggle'), ('smooth:high',), ('hand:left',),
                         ('box_larger',), ('cycle_monitor',), ('toggle_video',)):
            with self.subTest(commands=commands):
                clock = {'now': 10.0, 'step': 0, 'commands': None}
                times = (10.05, 10.10, 10.35, 10.40, 10.45, 10.50,
                         10.55, 10.60, 10.65, 10.70, 10.90, 10.95)
                # Delayed pinch/open, duplicate open and reordered pinch must
                # neither restart input nor clear the post-command open latch.
                samples = ((1, 10.05, 'point'), (2, 10.10, 'pinch'), (3, 10.35, 'pinch'),
                           (4, 10.20, 'pinch'), (5, 10.45, 'pinch'), (6, 10.25, 'point'),
                           (7, 10.55, 'point'), (8, 10.60, 'pinch'), (8, 10.60, 'point'),
                           (7, 10.55, 'pinch'), (11, 10.90, 'pinch'), (12, 10.95, 'point'))
                class ScriptedCamera(FakeCamera):
                    def latest(self):
                        clock['step'] += 1
                        clock['now'] = times[clock['step']-1]
                        return self.frame, clock['now'], clock['step'], None

                class ScriptedWorker(FakeWorker):
                    def poll(self):
                        seq, capture, pose = samples[clock['step']-1]
                        if clock['step'] == 3:
                            for command in commands:
                                clock['commands'].put(command)
                        return seq, capture, clock['now'], [hand('Right', pose=pose)]

                def listener(queue):
                    clock['commands'] = queue
                    queue.put('toggle')

                sink = RecordingSink()
                controller = GestureController(sink, 1920, 1080)
                with patch('gesture_control.app.GestureController', return_value=controller), \
                     patch('gesture_control.app.time.monotonic', side_effect=lambda: clock['now']):
                    result, _, _ = self.run_loop([0]*11+[27], extra_commands=listener,
                                                worker_class=ScriptedWorker, camera_class=ScriptedCamera)
                self.assertEqual(result, 0)
                self.assertEqual([e for e in sink.events if e[0] in ('press', 'release', 'click')],
                                 [('press', 'left'), ('press', 'left'), ('release', 'left')])

    def test_telemetry_failure_after_mouse_down_stops_and_cleans_up(self):
        from gesture_control.controller import GestureController
        from tests.test_controller import RecordingSink
        from gesture_control.diagnostics import Meter
        sink = RecordingSink()
        controller = GestureController(sink, 1920, 1080)
        controller.arm()
        controller.update([hand()], -1.0)
        controller.update([hand(pose='pinch')], 0)
        controller.update([hand(pose='pinch')], .23)
        self.assertIn(('press', 'left'), sink.events)
        with patch('gesture_control.app.GestureController', return_value=controller), \
             patch.object(Meter, 'observe', side_effect=RuntimeError('fake telemetry exception')), \
             redirect_stderr(io.StringIO()):
            result, _, _ = self.run_loop([0, 27])
        self.assertEqual(result, 1)
        self.assertFalse(controller.armed)
        self.assertEqual(sink.events[-1], ('release_all',))

    def test_return_from_slow_telemetry_rechecks_age_before_emitting_input(self):
        from gesture_control.controller import GestureController
        from gesture_control.diagnostics import Meter
        from tests.test_controller import RecordingSink
        clock = {'now': 10.0}
        sink = RecordingSink()
        controller = GestureController(sink, 1920, 1080)
        original_observe = Meter.observe
        class TickCamera(FakeCamera):
            def latest(self):
                clock['now'] += .01  # capture strictly after F8's barrier
                return super().latest()
        def delayed_observe(meter, *args, **kwargs):
            original_observe(meter, *args, **kwargs)
            clock['now'] += 1  # a fake stall; never sleep or exercise real telemetry I/O
        with patch('gesture_control.app.GestureController', return_value=controller), \
             patch('gesture_control.app.time.monotonic', side_effect=lambda: clock['now']), \
             patch.object(Meter, 'observe', delayed_observe):
            result, _, _ = self.run_loop([0, 27], extra_commands=['toggle'], camera_class=TickCamera)
        self.assertEqual(result, 0)
        self.assertFalse(controller.armed)
        self.assertFalse(any(e[0] in ('move', 'press', 'click') for e in sink.events))

    def test_return_from_slow_sink_rechecks_watchdog_before_drawing(self):
        from gesture_control.controller import GestureController
        from tests.test_controller import RecordingSink
        clock = {'now': 10.0}
        class TickCamera(FakeCamera):
            def latest(self):
                clock['now'] += .01
                return super().latest()
        class SlowSink(RecordingSink):
            def move_to(self, x, y):
                super().move_to(x, y)
                clock['now'] += 1
        sink = SlowSink()
        controller = GestureController(sink, 1920, 1080)
        controller.disarm = Mock(wraps=controller.disarm)
        with patch('gesture_control.app.GestureController', return_value=controller), \
             patch('gesture_control.app.time.monotonic', side_effect=lambda: clock['now']):
            result, _, _ = self.run_loop([27], extra_commands=['toggle'], camera_class=TickCamera)
        self.assertEqual(result, 0)
        self.assertTrue(any(e[0] == 'move' for e in sink.events))
        self.assertIn('Camera or detector stalled; press F8 to rearm',
                      [call.args[0] for call in controller.disarm.call_args_list])

    def test_future_result_cannot_become_acceptable_during_telemetry_delay(self):
        from gesture_control.controller import GestureController
        from gesture_control.diagnostics import Meter
        from tests.test_controller import RecordingSink
        clock = {'now': 10.0}
        class TickCamera(FakeCamera):
            def latest(self):
                clock['now'] += .01
                return super().latest()
        class FutureWorker(FakeWorker):
            def submit(self, frame, captured_at, sequence):
                self.result = (sequence, captured_at+.05, captured_at+.05, [hand('Right')])
                return True
        original_observe = Meter.observe
        def delay(meter, *args, **kwargs):
            original_observe(meter, *args, **kwargs)
            clock['now'] += .1
        sink = RecordingSink()
        controller = GestureController(sink, 1920, 1080)
        with patch('gesture_control.app.GestureController', return_value=controller), \
             patch('gesture_control.app.time.monotonic', side_effect=lambda: clock['now']), \
             patch.object(Meter, 'observe', delay):
            result, _, _ = self.run_loop([27], extra_commands=['toggle'],
                                        camera_class=TickCamera, worker_class=FutureWorker)
        self.assertEqual(result, 0)
        self.assertFalse(any(e[0] in ('move', 'press', 'click') for e in sink.events))

    def test_main_loop_cannot_finish_a_blocked_ui_call_until_it_returns(self):
        import threading
        from gesture_control.controller import GestureController
        from tests.test_controller import RecordingSink
        entered, unblock, finished = (threading.Event() for _ in range(3))
        sink = RecordingSink()
        controller = GestureController(sink, 1920, 1080)
        outputs = []
        def blocked_compose(*args, **kwargs):
            entered.set()
            if not unblock.wait(2):
                raise RuntimeError('test unblock timeout')
            return np.zeros((64, 224, 3), dtype=np.uint8)
        def loop():
            try:
                outputs.append(self.run_loop([27])[0])
            finally:
                finished.set()
        with patch('gesture_control.app.GestureController', return_value=controller), \
             patch('gesture_control.app.compose', side_effect=blocked_compose):
            thread = threading.Thread(target=loop)
            thread.start()
            try:
                self.assertTrue(entered.wait(1))
                self.assertFalse(finished.is_set())  # no claimed UI completion deadline
            finally:
                unblock.set()
                thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(outputs, [0])
        self.assertFalse(controller.armed)

    @staticmethod
    def _clock():
        state = {"t": 1000.0}

        def tick():
            state["t"] += 0.2
            return state["t"]

        return tick


if __name__ == "__main__":
    unittest.main()
