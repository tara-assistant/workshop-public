import unittest

from gesture_control.controller import GestureController
from gesture_control.geometry import HandData, Point, ScreenRect
from tests.test_geometry import make_hand


class RecordingSink:
    def __init__(self):
        self.events = []

    def move_to(self, x, y):
        self.events.append(("move", x, y))

    def click(self, button):
        self.events.append(("click", button))

    def press(self, button):
        self.events.append(("press", button))

    def release(self, button):
        self.events.append(("release", button))

    def scroll(self, amount):
        self.events.append(("scroll", amount))

    def zoom(self, amount):
        self.events.append(("zoom", amount))

    def release_all(self):
        self.events.append(("release_all",))


class FailOnceSink(RecordingSink):
    def __init__(self):
        super().__init__()
        self.failures_remaining = 1

    def release_all(self):
        self.events.append(("release_all",))
        if self.failures_remaining:
            self.failures_remaining -= 1
            raise RuntimeError("synthetic release failure")


class FailAlwaysSink(RecordingSink):
    def release_all(self):
        self.events.append(("release_all",))
        raise RuntimeError("persistent release failure")


def hand(label="Left", x=0.5, y_shift=0.0, pose="point"):
    return HandData(label, make_hand(x=x, y_shift=y_shift, pose=pose))


def drifted_pinch(label="Left", x=0.5, dx=0.05):
    """A pinch whose fingertips have slid sideways while closing; the knuckle stays put."""
    points = list(make_hand(x=x, pose="pinch"))
    for tip in (4, 8):
        points[tip] = Point(points[tip].x + dx, points[tip].y)
    return HandData(label, tuple(points))


def last_move(sink):
    return [event for event in sink.events if event[0] == "move"][-1]


class ControllerTests(unittest.TestCase):
    def setUp(self):
        self.sink = RecordingSink()
        self.controller = GestureController(self.sink, 1000, 800)

    def test_disarmed_controller_emits_no_desktop_action(self):
        self.controller.update([hand()], 0.0)
        self.assertEqual(self.sink.events, [])
        self.assertFalse(self.controller.armed)

    def test_point_moves_only_after_arm(self):
        self.controller.arm()
        self.controller.update([hand()], 1.0)
        self.assertTrue(any(event[0] == "move" for event in self.sink.events))

    def test_short_thumb_index_pinch_clicks_and_long_pinch_drags(self):
        self.controller.arm()
        self.controller.update([hand()], -1.0)  # fresh open after first arm
        pinch = hand(pose="pinch")
        point = hand(pose="point")
        self.controller.update([pinch], 0.0)
        self.controller.update([point], 0.10)
        self.assertIn(("click", "left"), self.sink.events)

        self.sink.events.clear()
        self.controller.update([pinch], 1.0)
        self.controller.update([pinch], 1.24)
        self.assertIn(("press", "left"), self.sink.events)
        self.controller.update([point], 1.30)
        self.assertIn(("release", "left"), self.sink.events)

    def test_two_hand_pinch_spread_zoom_never_starts_drag(self):
        self.controller.arm()
        self.controller.update([hand()], -1.0)  # fresh open after first arm
        first = hand("Left", x=0.28, pose="pinch")
        second = hand("Right", x=0.72, pose="pinch")
        self.controller.update([first, second], 0.0)
        self.controller.update([first, second], 0.10)
        spread = hand("Right", x=0.82, pose="pinch")
        self.controller.update([first, spread], 0.15)
        self.assertIn(("zoom", 3), self.sink.events)
        self.assertNotIn(("press", "left"), self.sink.events)

    def test_two_hand_zoom_requires_all_pinches_to_release_before_new_drag(self):
        self.controller.arm()
        self.controller.update([hand("Left"), hand("Right")], -1.0)  # fresh open after first arm
        first = hand("Left", x=0.28, pose="pinch")
        second = hand("Right", x=0.72, pose="pinch")
        self.controller.update([first, second], 0.0)
        self.controller.update([first, second], 0.10)
        self.controller.update([hand("Left", x=0.28), second], 0.20)
        self.controller.update([hand("Left", x=0.28), second], 0.45)
        self.assertNotIn(("press", "left"), self.sink.events)

        self.controller.update([hand("Left", x=0.28), hand("Right", x=0.72)], 0.50)
        self.controller.update([first], 0.60)
        self.controller.update([first], 0.83)
        # The reselected hand arrived already pinching: it must open before it can press.
        self.assertNotIn(("press", "left"), self.sink.events)
        self.controller.update([hand("Left", x=0.28)], 0.90)
        self.controller.update([first], 1.00)
        self.controller.update([first], 1.23)
        self.assertIn(("press", "left"), self.sink.events)

    def test_two_finger_vertical_motion_scrolls_with_bounded_steps(self):
        self.controller.arm()
        self.controller.update([hand(pose="scroll")], 0.0)
        self.controller.update([hand(y_shift=-0.10, pose="scroll")], 0.03)
        self.assertIn(("scroll", 4), self.sink.events)

    def test_selected_hand_loss_during_drag_disarms_until_deliberate_rearm(self):
        self.controller.arm()
        self.controller.update([hand()], -1.0)  # fresh open after first arm
        pinch = hand(pose="pinch")
        self.controller.update([pinch], 0.0)
        self.controller.update([pinch], 0.23)
        self.assertIn(("press", "left"), self.sink.events)
        self.controller.update([], 0.30)
        self.assertIn(("release_all",), self.sink.events)
        self.controller.update([], 30.0)
        self.assertFalse(self.controller.armed)
        self.sink.events.clear()
        # The hand returns still pinching: it must open before it can press again.
        for step in range(10):
            self.controller.update([pinch], 31.0 + step * 0.1)
        self.assertNotIn(("press", "left"), self.sink.events)
        self.controller.arm()
        self.controller.update([hand(pose="point")], 33.0)
        self.assertTrue(any(event[0] == "move" for event in self.sink.events))

    def test_tracking_loss_releases_then_disarms(self):
        self.controller = GestureController(self.sink, 1000, 800, lost_hand_disarm_seconds=0.65)
        self.controller.arm()
        self.controller.update([hand()], -1.0)  # fresh open after first arm
        pinch = hand(pose="pinch")
        self.controller.update([pinch], 0.0)
        self.controller.update([pinch], 0.23)
        self.assertIn(("press", "left"), self.sink.events)
        self.controller.update([], 0.30)
        self.assertIn(("release_all",), self.sink.events)
        self.controller.update([], 1.0)
        self.assertFalse(self.controller.armed)
        self.assertIn("rearm", self.controller.message)

    def test_losing_selected_hand_disarms_without_transferring_drag(self):
        self.controller.arm()
        self.controller.update([hand()], -1.0)  # fresh open after first arm
        self.controller.update([hand("Left", pose="pinch")], 0.0)
        self.controller.update([hand("Left", pose="pinch")], 0.23)
        self.assertIn(("press", "left"), self.sink.events)
        self.controller.update([hand("Right", pose="point")], 0.30)
        self.assertFalse(self.controller.armed)
        self.assertIn(("release_all",), self.sink.events)
        self.assertIn("Selected hand changed", self.controller.message)

    def test_losing_the_selected_hand_with_nothing_held_switches_hands(self):
        self.controller.arm()
        self.controller.update([hand("Left", x=0.3), hand("Right", x=0.7)], 0.0)
        self.assertGreater(self.controller.last_cursor[0], 800)  # right hand selected
        self.controller.update([hand("Left", x=0.3)], 0.1)
        self.assertTrue(self.controller.armed)
        self.assertLess(self.controller.last_cursor[0], 300)  # now following the left hand

    def test_losing_the_selected_hand_during_a_pending_pinch_disarms(self):
        self.controller.arm()
        self.controller.update([hand()], -1.0)  # fresh open after first arm
        self.controller.update([hand("Left", pose="pinch")], 0.0)
        self.controller.update([hand("Right", pose="point")], 0.05)
        self.assertFalse(self.controller.armed)
        self.assertIn("Selected hand changed", self.controller.message)

    def test_duplicate_handedness_labels_disarm_as_ambiguous(self):
        self.controller.arm()
        self.controller.update([hand("Left", x=0.3), hand("Left", x=0.7)], 0.0)
        self.assertFalse(self.controller.armed)
        self.assertIn("Ambiguous", self.controller.message)

    def test_slow_cursor_motion_is_emitted_against_last_sent_position(self):
        self.controller.arm()
        for frame in range(20):
            self.controller.update([hand(x=0.25 + frame * 0.012)], frame / 30.0)
        moves = [event for event in self.sink.events if event[0] == "move"]
        self.assertGreater(len(moves), 3)
        self.assertGreater(moves[-1][1], moves[0][1] + 100)
        # The fingertip ends at u about 0.53 of the box, so about 530 px, minus filter lag.
        self.assertGreaterEqual(self.controller.last_cursor[0], 450)

    def test_click_lands_where_the_finger_aimed_not_where_it_drifted(self):
        self.controller.arm()
        for frame in range(10):
            self.controller.update([hand(x=0.5)], frame / 30.0)
        aimed = last_move(self.sink)[1]
        self.controller.update([drifted_pinch(dx=0.05)], 0.40)
        self.controller.update([hand(x=0.5)], 0.50)
        self.assertIn(("click", "left"), self.sink.events)
        # Without freezing, the 0.05 slide would move the cursor by about 80 px.
        self.assertLessEqual(abs(self.controller.last_cursor[0] - aimed), 2)
        self.assertLessEqual(abs(last_move(self.sink)[1] - aimed), 2)

    def test_cursor_is_held_still_during_the_click_dwell(self):
        self.controller.arm()
        for frame in range(10):
            self.controller.update([hand(x=0.5)], frame / 30.0)
        self.controller.update([drifted_pinch(x=0.5)], 0.40)
        moves_before = [e for e in self.sink.events if e[0] == "move"]
        self.controller.update([drifted_pinch(x=0.56)], 0.45)
        self.controller.update([drifted_pinch(x=0.60)], 0.50)
        moves_after = [e for e in self.sink.events if e[0] == "move"]
        self.assertEqual(moves_before, moves_after)

    def test_drag_follows_hand_displacement_from_the_press(self):
        self.controller.arm()
        for frame in range(10):
            self.controller.update([hand(x=0.5)], frame / 30.0)
        self.controller.update([drifted_pinch(x=0.5)], 0.40)
        self.controller.update([drifted_pinch(x=0.5)], 0.63)
        self.assertIn(("press", "left"), self.sink.events)
        start = self.controller.last_cursor[0]
        for step in range(15):
            self.controller.update([drifted_pinch(x=0.56)], 0.70 + step / 30.0)
        # 0.06 of the frame is 0.1 of the box width, about 99 px on a 1000 px target.
        self.assertAlmostEqual(self.controller.last_cursor[0] - start, 99, delta=10)

    def test_cursor_never_targets_the_outer_two_pixels(self):
        self.controller.arm()
        self.controller.update([hand(x=-1.0)], 0.0)
        self.assertEqual(self.controller.last_cursor[0], 2)
        self.controller.update([hand(x=2.0)], 5.0)
        self.assertLessEqual(self.controller.last_cursor[0], 997)

    def test_right_hand_is_preferred_when_both_are_visible(self):
        both = [hand("Left", x=0.3), hand("Right", x=0.7)]
        self.controller.arm()
        self.controller.update(both, 0.0)
        self.assertGreater(self.controller.last_cursor[0], 800)

        left_pref = GestureController(RecordingSink(), 1000, 800, preferred_hand="left")
        left_pref.arm()
        left_pref.update(both, 0.0)
        self.assertLess(left_pref.last_cursor[0], 300)

    def test_lone_left_hand_works_when_right_is_preferred(self):
        self.controller.arm()
        self.controller.update([hand("Left", x=0.5)], 0.0)
        self.assertIsNotNone(self.controller.last_cursor)

    def test_switching_monitor_releases_held_input_and_maps_to_negative_coordinates(self):
        self.controller.arm()
        for frame in range(10):
            self.controller.update([hand(x=0.5)], frame / 30.0)
        self.controller.update([drifted_pinch(x=0.5)], 0.40)
        self.controller.update([drifted_pinch(x=0.5)], 0.63)
        self.assertIn(("press", "left"), self.sink.events)
        self.sink.events.clear()
        self.controller.set_target(ScreenRect(-1920, 0, 1920, 1080), "LAPTOP")
        self.assertIn(("release_all",), self.sink.events)
        self.assertTrue(self.controller.armed)
        self.controller.update([hand(x=0.5)], 1.0)
        x, y = self.controller.last_cursor
        self.assertTrue(-1920 <= x <= -1)
        self.assertTrue(0 <= y <= 1079)

    def test_switching_monitor_with_failed_release_disarms(self):
        sink = FailAlwaysSink()
        controller = GestureController(sink, 1000, 800)
        controller.arm()
        controller.set_target(ScreenRect(-1920, 0, 1920, 1080), "LAPTOP")
        self.assertFalse(controller.armed)
        self.assertIsNotNone(controller.release_warning)

    def test_box_resize_is_clamped_and_releases_held_input(self):
        self.controller.arm()
        self.sink.events.clear()
        for _ in range(40):
            self.controller.adjust_box(self.controller.BOX_STEP)
        self.assertAlmostEqual(self.controller.box_width, 0.9)
        for _ in range(40):
            self.controller.adjust_box(-self.controller.BOX_STEP)
        self.assertAlmostEqual(self.controller.box_width, 0.3)
        self.assertIn(("release_all",), self.sink.events)

    def test_switching_monitor_while_pinched_does_not_press_until_pinch_opens(self):
        self.controller.arm()
        self.controller.update([hand(pose="point")], 0.0)
        self.controller.set_target(ScreenRect(-1920, 0, 1920, 1080), "LAPTOP")
        self.sink.events.clear()
        for step in range(1, 10):
            self.controller.update([hand(pose="pinch")], step * 0.1)
        self.assertNotIn(("press", "left"), self.sink.events)
        self.assertNotIn(("click", "left"), self.sink.events)
        self.controller.update([hand(pose="point")], 1.5)
        self.controller.update([hand(pose="pinch")], 1.6)
        self.controller.update([hand(pose="pinch")], 1.9)
        self.assertIn(("press", "left"), self.sink.events)

    def test_box_resize_while_pinched_does_not_press(self):
        self.controller.arm()
        self.controller.update([hand(pose="pinch")], 0.0)
        self.controller.adjust_box(self.controller.BOX_STEP)
        self.sink.events.clear()
        for step in range(1, 10):
            self.controller.update([hand(pose="pinch")], step * 0.1)
        self.assertNotIn(("press", "left"), self.sink.events)
    def test_disarm_releases_owned_inputs_and_stops_processing(self):
        self.controller.arm()
        self.controller.disarm("F9")
        before = list(self.sink.events)
        self.controller.update([hand()], 1.0)
        self.assertEqual(self.sink.events, before)
        self.assertEqual(self.controller.message, "F9")

    def test_release_failure_is_reported_and_retried_before_rearming(self):
        sink = FailOnceSink()
        controller = GestureController(sink, 1000, 800)
        controller.arm()
        controller.disarm("F9")
        self.assertIsNotNone(controller.release_warning)
        controller.arm()
        self.assertIsNone(controller.release_warning)
        self.assertTrue(controller.armed)
        self.assertEqual(sink.events.count(("release_all",)), 2)

    def test_tracking_loss_release_failure_disarms_until_deliberate_rearm(self):
        sink = FailOnceSink()
        controller = GestureController(sink, 1000, 800)
        pinch = hand(pose="pinch")
        controller.arm()
        controller.update([hand()], -1.0)  # fresh open after first arm
        controller.update([pinch], 0.0)
        controller.update([pinch], 0.23)
        self.assertIn(("press", "left"), sink.events)

        controller.update([], 0.30)
        self.assertFalse(controller.armed)
        self.assertIn("Input release failed", controller.message)
        before_returning_hand = list(sink.events)
        controller.update([hand()], 0.40)
        self.assertEqual(sink.events, before_returning_hand)

        controller.arm()
        self.assertTrue(controller.armed)
        controller.update([hand()], 0.50)
        self.assertTrue(any(event[0] == "move" for event in sink.events))

    def test_persistent_tracking_loss_release_failure_blocks_gestures_and_rearm(self):
        sink = FailAlwaysSink()
        controller = GestureController(sink, 1000, 800)
        pinch = hand(pose="pinch")
        controller.arm()
        controller.update([pinch], 0.0)
        controller.update([pinch], 0.23)
        controller.update([], 0.30)
        self.assertFalse(controller.armed)
        self.assertIsNotNone(controller.release_warning)

        before_returning_hand = list(sink.events)
        controller.update([hand()], 0.40)
        self.assertEqual(sink.events, before_returning_hand)
        controller.arm()
        self.assertFalse(controller.armed)
        before_another_hand_update = list(sink.events)
        controller.update([hand()], 0.50)
        self.assertEqual(sink.events, before_another_hand_update)


if __name__ == "__main__":
    unittest.main()
