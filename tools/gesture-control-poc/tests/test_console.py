import queue
import unittest
from unittest.mock import patch

import numpy as np

from tests.cv2_stub import install
install()  # no native cv2 in offline checks

from gesture_control import console as C
from gesture_control.app import Meter, build_console_state, chord_command, format_readout
from gesture_control.controller import GestureController
from tests.test_controller import RecordingSink, hand

STATE = {"armed": True, "live": True, "mode": "POINTER", "message": "ok", "hand_pref": "right",
         "box_width": 0.6, "smoothing": "medium", "video_expanded": False}


class PanelTests(unittest.TestCase):
    def test_panel_is_opaque_narrow_and_exposes_every_button(self):
        image, regions, slot = C.Panel().render(STATE)
        self.assertEqual(image.shape[2], 3)  # plain BGR, no alpha channel
        self.assertLessEqual(image.shape[1], 232)
        names = {name for name, _ in regions}
        self.assertEqual(names, {"hand:right", "hand:left", "hand:any", "box_smaller", "box_larger",
                                 "smooth:low", "smooth:medium", "smooth:high", "video_toggle"})
        for name, (x0, y0, x1, y1) in regions:
            self.assertTrue(0 <= x0 < x1 <= image.shape[1] and 0 <= y0 < y1 <= image.shape[0], name)
        # opaque: the empty corner is the solid panel colour, not see-through
        self.assertEqual(tuple(image[2, 2]), C.PANEL_BG[::-1])

    def test_every_region_is_found_by_its_centre(self):
        _, regions, _ = C.Panel().render(STATE)
        for name, (x0, y0, x1, y1) in regions:
            self.assertEqual(C.region_at(regions, (x0 + x1) // 2, (y0 + y1) // 2), name)

    def test_every_button_is_an_allowed_command_or_ui_only(self):
        _, regions, _ = C.Panel().render(STATE)
        for name, _ in regions:
            self.assertTrue(name in C.ALLOWED_COMMANDS or name in C.UI_ONLY, name)
        self.assertNotIn("toggle", C.ALLOWED_COMMANDS)  # arming stays keyboard-only
        self.assertNotIn("disarm", C.ALLOWED_COMMANDS)
        self.assertNotIn("quit", C.ALLOWED_COMMANDS)

    def test_camera_slot_is_sixteen_by_nine_and_inside_the_panel(self):
        image, _, (x, y, w, h) = C.Panel().render(STATE)
        self.assertTrue(x >= 0 and y >= 0 and x + w <= image.shape[1] and y + h <= image.shape[0])
        self.assertAlmostEqual(w / h, 16 / 9, delta=0.03)

    def test_panel_scale_scales_size(self):
        small = C.Panel(1.0)
        large = C.Panel(2.0)
        self.assertAlmostEqual(large.width / small.width, 2.0, places=1)
        self.assertAlmostEqual(large.height() / small.height(), 2.0, delta=0.1)

    def test_hover_changes_the_picture(self):
        panel = C.Panel()
        plain, _, _ = panel.render(STATE)
        hovered, _, _ = panel.render(STATE, hover="box_larger")
        self.assertFalse(np.array_equal(plain, hovered))

    def test_toggle_button_label_follows_the_state(self):
        panel = C.Panel()
        closed, _, _ = panel.render(STATE)
        opened, _, _ = panel.render(dict(STATE, video_expanded=True))
        self.assertFalse(np.array_equal(closed, opened))

    def test_warning_and_disarmed_states_render(self):
        panel = C.Panel()
        panel.render(dict(STATE, armed=False))
        panel.render(dict(STATE, warning="Input release failed: boom"))
        self.assertEqual(C.status_text(dict(STATE, warning="x"))[0], "RELEASE ERROR")
        self.assertEqual(C.status_text(dict(STATE, live=False))[0], "DRY RUN · ARMED")
        self.assertEqual(C.status_text(dict(STATE, armed=False))[0], "LIVE · DISARMED")
        self.assertEqual(C.status_text(dict(STATE, stale=True))[0], "TRACKING STALE")

    def test_gesture_row_follows_the_controller_mode(self):
        self.assertEqual(C.gesture_from_mode("POINTER"), "point")
        self.assertEqual(C.gesture_from_mode("PINCH · LEFT"), "pinch")
        self.assertEqual(C.gesture_from_mode("DRAG · RIGHT"), "rclick")
        self.assertEqual(C.gesture_from_mode("SCROLL"), "scroll")
        self.assertEqual(C.gesture_from_mode("ZOOM · SPREAD/PINCH"), "zoom")
        self.assertIsNone(C.gesture_from_mode("ZOOM · RELEASE PINCH"))
        self.assertIsNone(C.gesture_from_mode("ARMED · NO HAND"))

    def test_state_key_changes_only_when_something_drawn_changes(self):
        self.assertEqual(C.state_key(STATE), C.state_key(dict(STATE, irrelevant=1)))
        self.assertNotEqual(C.state_key(STATE), C.state_key(dict(STATE, smoothing="high")))
        self.assertNotEqual(C.state_key(STATE), C.state_key(dict(STATE, video_expanded=True)))


class ComposeTests(unittest.TestCase):
    def setUp(self):
        self.panel = C.Panel()
        self.image, _, self.slot = self.panel.render(STATE)
        self.frame = np.full((720, 1280, 3), 90, dtype=np.uint8)
        self.frame[:, :640] = 200  # left half bright, to see mirroring

    def test_collapsed_window_is_just_the_panel_with_a_thumbnail(self):
        canvas = C.compose(self.image, self.slot, self.frame, False)
        self.assertEqual(canvas.shape, self.image.shape)
        x, y, w, h = self.slot
        self.assertGreater(int(canvas[y + h // 2, x + 4].mean()), 150)
        self.assertLess(int(canvas[y + h // 2, x + w - 4].mean()), 120)

    def test_mirror_flips_the_picture(self):
        canvas = C.compose(self.image, self.slot, self.frame, False, mirror=True)
        x, y, w, h = self.slot
        self.assertLess(int(canvas[y + h // 2, x + 4].mean()), 120)
        self.assertGreater(int(canvas[y + h // 2, x + w - 4].mean()), 150)

    def test_expanded_window_puts_the_big_camera_beside_the_panel(self):
        calls = []
        canvas = C.compose(self.image, self.slot, self.frame, True, lambda img, big: calls.append((img.shape, big)),
                           big_width=640)
        self.assertEqual(canvas.shape[1], self.image.shape[1] + 640)
        self.assertGreaterEqual(canvas.shape[0], self.image.shape[0])
        self.assertEqual(calls, [((360, 640, 3), True)])

    def test_annotation_sees_the_thumbnail_at_its_own_size(self):
        calls = []
        C.compose(self.image, self.slot, self.frame, False, lambda img, big: calls.append((img.shape[:2], big)))
        self.assertEqual(calls, [((self.slot[3], self.slot[2]), False)])

    def test_no_frame_shows_a_waiting_picture_instead_of_failing(self):
        small = C.compose(self.image, self.slot, None, False)
        big = C.compose(self.image, self.slot, None, True, big_width=640)
        self.assertEqual(small.shape, self.image.shape)
        self.assertEqual(big.shape[1], self.image.shape[1] + 640)

    def test_fit_video_keeps_the_aspect(self):
        self.assertEqual(C.fit_video(self.frame, 640).shape, (360, 640, 3))
        self.assertEqual(C.fit_video(np.zeros((480, 640, 3), np.uint8), 320).shape, (240, 320, 3))


class StateAndMeterTests(unittest.TestCase):
    def test_console_state_keeps_reason_and_identifies_simulation(self):
        controller = GestureController(RecordingSink(), 1000, 800)
        dry = build_console_state(controller, False, False, False)
        self.assertEqual(dry["message"], controller.message)
        self.assertTrue(C.status_text(dry)[0].startswith("DRY RUN"))
        self.assertEqual(dry["action"], "SIMULATED no action")
        live = build_console_state(controller, True, False, True)
        self.assertNotIn("will not move", live["message"])
        self.assertTrue(live["video_expanded"])
        for value in live.values():
            self.assertIsInstance(value, (str, int, float, bool, type(None)))

    def render_assembled(self, controller, live=False, stale=False, detail=""):
        # Render real PIL text into an array; cv2 is a ModuleType stub above.
        state = build_console_state(controller, live, stale, False, detail)
        drawn = []
        original = C._Ink.text

        def record(ink, style, text, x, y, font):
            drawn.append((style, text, x, y, font.getbbox(text)))
            return original(ink, style, text, x, y, font)

        panel = C.Panel()  # default scale, fonts and six-line footer budget
        with patch.object(C._Ink, "text", record):
            image, regions, slot = panel.render(state)
        _, baseline_regions, baseline_slot = panel.render(STATE)
        self.assertEqual(regions, baseline_regions)  # no additional controls
        self.assertEqual(slot, baseline_slot)
        self.assertEqual(image.shape, (panel.height(), panel.width, 3))
        footer_top = slot[1] - panel.s(30 + 94)
        footer = [d for d in drawn if footer_top <= d[3] < slot[1] - panel.s(30)]
        self.assertLessEqual(len(footer), 6)
        for _, _, x, y, box in footer:
            self.assertGreaterEqual(x + box[0], panel.s(16))
            self.assertLessEqual(x + box[2], image.shape[1] - panel.s(16))
            self.assertGreaterEqual(y + box[1], footer_top)
            self.assertLess(y + box[3], slot[1] - panel.s(30 + 4))
        return state, drawn, footer

    def test_assembled_dry_run_renders_loss_reason_and_simulated_action(self):
        controller = GestureController(RecordingSink(), 1000, 800)
        controller.arm()
        controller.update([hand()], 0.0)
        controller.update([hand(pose="pinch")], 0.1)
        controller.update([], 0.2)
        self.assertFalse(controller.armed)
        state, drawn, footer = self.render_assembled(controller)
        text = " ".join(d[1] for d in footer)
        self.assertEqual(state["message"], controller.message)
        self.assertIn("Selected hand lost; press F8 to rearm", text)
        self.assertIn(state["action"], text)
        self.assertTrue(state["action"].startswith("SIMULATED "))
        self.assertIn("DRY RUN", " ".join(d[1] for d in drawn))
        self.assertNotIn("LIVE API", text)

    def test_assembled_dry_run_keeps_stale_detail_and_simulation(self):
        controller = GestureController(RecordingSink(), 1000, 800)
        controller.arm()
        state, drawn, footer = self.render_assembled(
            controller, stale=True, detail="Tracking stale; press F8 to rearm")
        self.assertIn("Tracking stale; press F8 to rearm", " ".join(d[1] for d in footer))
        self.assertEqual(C.status_text(state)[0], "TRACKING STALE")
        self.assertIn("SIMULATED no action", " ".join(d[1] for d in drawn))

    def test_assembled_warning_keeps_recovery_failed_action_and_live_detail(self):
        class FailingCleanup(RecordingSink):
            def release_all(self):
                raise RuntimeError("retry required")

        controller = GestureController(FailingCleanup(), 1000, 800)
        controller.disarm("Input release failed; press F8 after cleanup succeeds")
        controller.arm()  # failed deliberate retry supplies actual recovery message
        self.assertFalse(controller.armed)
        self.assertIsNotNone(controller.release_warning)
        for live, detail, expected in (
            (False, "", controller.message),
            (True, "", controller.message),
            (True, "Camera read failed; restart camera", "Camera read failed; restart camera"),
        ):
            with self.subTest(live=live, detail=detail):
                state, drawn, footer = self.render_assembled(controller, live=live, detail=detail)
                self.assertEqual(C.status_text(state)[0], "RELEASE ERROR")
                self.assertIn("RELEASE ERROR", [d[1] for d in drawn])
                self.assertEqual(state["message"], expected)
                self.assertIn(expected, " ".join(d[1] for d in footer))
                self.assertIn(state["warning"], " ".join(d[1] for d in footer))
                self.assertIn(state["action"], " ".join(d[1] for d in footer))
                self.assertIn("FAILED", state["action"])
                self.assertTrue(state["action"].startswith("LIVE API " if live else "SIMULATED "))
                # Actual wrap budgets are two lines per distinct block under warning.
                expected_rows = []
                for style, value in (("red", state["warning"]), ("ink", expected),
                                     ("red", state["action"])):
                    chunks = C._wrap(value, 32)
                    self.assertLessEqual(len(chunks), 2)
                    expected_rows.extend((style, chunk) for chunk in chunks)
                self.assertEqual([(d[0], d[1]) for d in footer], expected_rows)

    def test_meter_rates_and_latencies(self):
        meter = Meter()
        self.assertIsNone(meter.camera_fps)
        for step in range(10):
            meter.camera_frame(step / 30)
            meter.loop_tick(step / 100)
        self.assertAlmostEqual(meter.camera_fps, 30.0, places=3)
        self.assertAlmostEqual(meter.loop_fps, 100.0, places=3)
        meter.result(1.00, 1.03, 1.05)
        self.assertAlmostEqual(meter.detect_ms, 30.0, places=3)
        self.assertAlmostEqual(meter.cursor_ms, 50.0, places=3)
        self.assertIn("read>apply p50/p95 50/50 ms", format_readout(meter, True))
        self.assertIn("50/50 ms", format_readout(meter, False))
        self.assertIn("--", format_readout(Meter(), True))

    def test_video_chord(self):
        self.assertEqual(chord_command(0x50, True, True), "toggle_video")
        self.assertIsNone(chord_command(0x50, True, False))


class SafetyAndPipelineTests(unittest.TestCase):
    def test_click_gate_only_passes_whitelisted_commands_and_the_ui_toggle(self):
        for name in C.ALLOWED_COMMANDS:
            self.assertEqual(C.click_command(name), name)
        self.assertEqual(C.click_command("video_toggle"), "toggle_video")
        for forbidden in ("toggle", "disarm", "quit", "cycle_monitor", "arm", "", None, "hand:", "smooth:warp"):
            self.assertIsNone(C.click_command(forbidden), forbidden)

    def test_panel_renderer_shows_the_newest_finished_picture_and_ignores_repeats(self):
        import time
        from gesture_control.app import PanelRenderer

        renderer = PanelRenderer(C.Panel())
        try:
            self.assertIsNone(renderer.latest())
            renderer.request("a", STATE, None)
            renderer.request("a", STATE, None)  # same key: no second render
            renderer.request("b", dict(STATE, smoothing="high"), "box_larger")
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline and (renderer.latest() is None or renderer.latest()[0] != "b"):
                time.sleep(0.01)
            key, image, regions, slot = renderer.latest()
            self.assertEqual(key, "b")
            self.assertEqual(image.shape[2], 3)
            self.assertTrue(regions)
        finally:
            renderer.close()

    def test_inference_width_is_range_checked(self):
        import argparse
        from gesture_control.app import build_parser, parse_inference_width

        self.assertEqual(parse_inference_width("640"), 640)
        for bad in ("0", "-5", "99999", "wide"):
            with self.assertRaises(argparse.ArgumentTypeError):
                parse_inference_width(bad)
        self.assertEqual(build_parser().parse_args([]).smoothing, "low")

    def test_a_new_frame_replaces_the_one_waiting_for_the_detector(self):
        import queue as q
        from gesture_control.app import LandmarkWorker

        worker = LandmarkWorker.__new__(LandmarkWorker)
        worker._input = q.Queue(maxsize=1)
        self.assertTrue(worker.submit("old", 1.0, 1))
        self.assertTrue(worker.submit("new", 2.0, 2))
        self.assertEqual(worker._input.get_nowait()[:3], ("new", 2.0, 2))

class ControllerTests(unittest.TestCase):
    def test_controller_interrupt_releases_and_requires_a_fresh_pinch(self):
        sink = RecordingSink()
        controller = GestureController(sink, 1000, 800)
        controller.arm()
        controller.update([hand()], -1.0)
        pinch = hand("Left", pose="pinch")
        controller.update([pinch], 0.0)
        sink.events.clear()
        controller.interrupt("Panel folded")
        self.assertIn(("release_all",), sink.events)
        for step in range(1, 10):
            controller.update([pinch], step * 0.1)
        self.assertNotIn(("press", "left"), sink.events)


class ControllerSettingTests(unittest.TestCase):
    def setUp(self):
        self.sink = RecordingSink()
        self.controller = GestureController(self.sink, 1000, 800)

    def test_hand_change_releases_and_blocks_a_held_pinch(self):
        self.controller.arm()
        self.controller.update([hand()], -1.0)
        pinch = hand("Left", pose="pinch")
        self.controller.update([pinch], 0.0)
        self.sink.events.clear()
        self.controller.set_preferred_hand("left")
        self.assertIn(("release_all",), self.sink.events)
        for step in range(1, 10):
            self.controller.update([pinch], step * 0.1)
        self.assertNotIn(("press", "left"), self.sink.events)
        self.assertEqual(self.controller.preferred_hand, "left")

    def test_invalid_or_unchanged_settings_do_nothing(self):
        self.controller.arm()
        self.sink.events.clear()
        self.controller.set_preferred_hand("banana")
        self.controller.set_preferred_hand("right")
        self.controller.set_smoothing("warp")
        self.controller.set_smoothing("medium")
        self.assertEqual(self.sink.events, [])

    def test_smoothing_change_rebuilds_the_filter(self):
        self.controller.set_smoothing("high")
        self.assertEqual(self.controller.smoothing_name, "high")
        self.controller.set_smoothing("low")
        self.assertEqual(self.controller.smoothing_name, "low")

    def test_hand_preference_picks_the_requested_hand(self):
        self.controller.set_preferred_hand("left")
        self.controller.arm()
        self.controller.update([hand("Right", x=0.3), hand("Left", x=0.7)], 0.0)
        self.assertEqual(self.controller.selected_label, "Left")


if __name__ == "__main__":
    unittest.main()
