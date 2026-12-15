import unittest

from tests.cv2_stub import install
install()  # no native cv2 in offline checks

from gesture_control.app import chord_command, parse_preview_width, parse_size
from gesture_control.geometry import ScreenRect
from gesture_control.monitors import Target, build_targets, choose_start


def two_monitors():
    return [
        Target("DISPLAY1", ScreenRect(0, 0, 2560, 1440), True),
        Target("DISPLAY2", ScreenRect(-1920, 180, 1920, 1080), False),
    ]


class MonitorTests(unittest.TestCase):
    def test_all_target_spans_the_virtual_desktop_including_negative_origin(self):
        targets = build_targets(two_monitors())
        self.assertEqual(len(targets), 3)
        everything = targets[-1]
        self.assertTrue(everything.is_all)
        self.assertEqual(
            (everything.rect.left, everything.rect.top, everything.rect.width, everything.rect.height),
            (-1920, 0, 4480, 1440),
        )
        self.assertEqual(len(everything.rect.parts), 2)

    def test_single_monitor_gets_no_all_target(self):
        self.assertEqual(len(build_targets(two_monitors()[:1])), 1)

    def test_choose_start_by_name_and_number(self):
        targets = build_targets(two_monitors())
        self.assertEqual(choose_start(targets, "primary"), 0)
        self.assertEqual(choose_start(targets, "all"), 2)
        self.assertEqual(choose_start(targets, "1"), 0)
        self.assertEqual(choose_start(targets, "2"), 1)

    def test_choose_start_rejects_bad_values(self):
        targets = build_targets(two_monitors())
        with self.assertRaises(ValueError):
            choose_start(targets, "3")
        with self.assertRaises(ValueError):
            choose_start(targets, "left")

    def test_chords_need_ctrl_and_alt(self):
        self.assertEqual(chord_command(0x4D, True, True), "cycle_monitor")
        self.assertEqual(chord_command(0xBB, True, True), "box_larger")
        self.assertEqual(chord_command(0xBD, True, True), "box_smaller")
        self.assertIsNone(chord_command(0x4D, True, False))
        self.assertIsNone(chord_command(0x4D, False, True))
        self.assertIsNone(chord_command(None, True, True))
        self.assertIsNone(chord_command(0x41, True, True))

    def test_parse_size(self):
        self.assertEqual(parse_size("1280x720"), (1280, 720))
        with self.assertRaises(Exception):
            parse_size("banana")
        with self.assertRaises(Exception):
            parse_size("10x10")


if __name__ == "__main__":
    unittest.main()
