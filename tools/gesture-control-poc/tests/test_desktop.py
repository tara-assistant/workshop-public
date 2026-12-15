import unittest
from unittest.mock import Mock

from gesture_control.desktop import PyAutoGuiSink


class DesktopReleaseTests(unittest.TestCase):
    def make_sink(self):
        sink = PyAutoGuiSink.__new__(PyAutoGuiSink)
        sink._pg = Mock()
        sink._pg.FAILSAFE = True
        sink._buttons_down = {"left"}
        sink._ctrl_down = True
        return sink

    def test_release_only_owned_inputs_and_restore_failsafe(self):
        sink = self.make_sink()
        sink._release_owned_inputs({"left"}, release_ctrl=True)
        sink._pg.mouseUp.assert_called_once_with(button="left")
        sink._pg.keyUp.assert_called_once_with("ctrl")
        self.assertTrue(sink._pg.FAILSAFE)
        self.assertEqual(sink._buttons_down, set())
        self.assertFalse(sink._ctrl_down)

    def test_failed_releases_retain_ownership_for_retry(self):
        sink = self.make_sink()
        sink._pg.mouseUp.side_effect = [RuntimeError("mouse release"), None]
        sink._pg.keyUp.side_effect = [RuntimeError("key release"), None]
        with self.assertRaisesRegex(RuntimeError, "mouse release"):
            sink._release_owned_inputs({"left"}, release_ctrl=True)
        self.assertEqual(sink._buttons_down, {"left"})
        self.assertTrue(sink._ctrl_down)
        self.assertTrue(sink._pg.FAILSAFE)

        sink._release_owned_inputs({"left"}, release_ctrl=True)
        self.assertEqual(sink._buttons_down, set())
        self.assertFalse(sink._ctrl_down)
        self.assertTrue(sink._pg.FAILSAFE)
        self.assertEqual(sink._pg.mouseUp.call_count, 2)
        self.assertEqual(sink._pg.keyUp.call_count, 2)


if __name__ == "__main__":
    unittest.main()
