import unittest

from gesture_control.geometry import (
    Point,
    ScreenRect,
    classify_hand,
    make_active_box,
    pinch_ratio,
    update_pinch,
)


def make_hand(x=0.5, y_shift=0.0, pose="point"):
    points = [Point(x, 0.50 + y_shift) for _ in range(21)]
    points[0] = Point(x, 0.75 + y_shift)
    points[5] = Point(x - 0.10, 0.50 + y_shift)
    points[17] = Point(x + 0.10, 0.50 + y_shift)
    points[4] = Point(x - 0.08, 0.65 + y_shift)
    # Default fingers are folded. The requested pose raises their tips.
    for tip, pip in ((8, 6), (12, 10), (16, 14), (20, 18)):
        points[pip] = Point(x, 0.48 + y_shift)
        points[tip] = Point(x, 0.68 + y_shift)
    if pose in {"point", "scroll"}:
        points[8] = Point(x + 0.04, 0.28 + y_shift)
    if pose == "scroll":
        points[12] = Point(x + 0.08, 0.26 + y_shift)
    elif pose == "point":
        points[12] = Point(x + 0.08, 0.68 + y_shift)
    if pose == "pinch":
        points[4] = Point(x + 0.04, 0.28 + y_shift)
        points[8] = Point(x + 0.045, 0.28 + y_shift)
    return tuple(points)


class GeometryTests(unittest.TestCase):
    def test_pinch_uses_palm_relative_distance_and_hysteresis(self):
        points = make_hand(pose="pinch")
        ratio = pinch_ratio(points, 8)
        self.assertLess(ratio, 0.30)
        self.assertTrue(update_pinch(ratio, False))
        self.assertTrue(update_pinch(0.40, True))
        self.assertFalse(update_pinch(0.50, True))

    def test_point_and_scroll_modes_are_distinct(self):
        self.assertEqual(classify_hand(make_hand(pose="point"), False), "point")
        self.assertEqual(classify_hand(make_hand(pose="scroll"), False), "scroll")
        self.assertEqual(classify_hand(make_hand(pose="idle"), False), "idle")

    def test_pinch_ratio_is_aspect_aware(self):
        # Thumb and index are 0.1 apart vertically only; on a 2:1 frame the palm is
        # twice as wide in real pixels, so the same gap is half as large relative to it.
        points = list(make_hand(pose="pinch"))
        points[4] = Point(0.5, 0.30)
        points[8] = Point(0.5, 0.40)
        self.assertAlmostEqual(pinch_ratio(points, 8, 1.0), 0.5, places=6)
        self.assertAlmostEqual(pinch_ratio(points, 8, 2.0), 0.25, places=6)

    def test_active_box_has_equal_pixel_scale_on_both_axes(self):
        for camera_aspect, target in ((16 / 9, 16 / 9), (4 / 3, 16 / 9), (16 / 9, 5 / 4), (16 / 9, 3.1)):
            box = make_active_box(camera_aspect, target, 0.6)
            self.assertAlmostEqual(box.width * camera_aspect / box.height, target, places=6)
            self.assertGreaterEqual(box.x0, 0.0)
            self.assertGreaterEqual(box.y0, 0.0)
            self.assertLessEqual(box.x0 + box.width, 1.0 + 1e-9)
            self.assertLessEqual(box.y0 + box.height, 1.0 + 1e-9)

    def test_active_box_clamps_size_and_center_inside_frame(self):
        box = make_active_box(16 / 9, 16 / 9, 5.0, center_x=-2.0, center_y=9.0)
        self.assertLessEqual(box.width, 0.95)
        self.assertGreaterEqual(box.x0, 0.0)
        self.assertLessEqual(box.y0 + box.height, 1.0 + 1e-9)
        tall = make_active_box(16 / 9, 0.3, 0.9)  # very tall target: height limit wins
        self.assertLessEqual(tall.height, 0.95 + 1e-9)

    def test_box_unit_clamps_but_free_unit_does_not(self):
        box = make_active_box(16 / 9, 16 / 9, 0.6)
        self.assertEqual(box.unit(-5.0, 9.0), (0.0, 1.0))
        u, v = box.unit_free(box.x0 - box.width, box.y0)
        self.assertAlmostEqual(u, -1.0)
        self.assertAlmostEqual(v, 0.0)

    def test_screen_rect_stays_inside_every_edge_even_with_negative_origin(self):
        left_monitor = ScreenRect(-1920, 0, 1920, 1080)
        self.assertEqual(left_monitor.point(0.0, 0.0), (-1918, 2))
        self.assertEqual(left_monitor.point(1.0, 1.0), (-3, 1077))
        self.assertEqual(left_monitor.point(-3.0, 4.0), (-1918, 1077))
        self.assertEqual(ScreenRect(0, 0, 1000, 800).point(0.0, 0.0), (2, 2))


if __name__ == "__main__":
    unittest.main()
