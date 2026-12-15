import unittest
from unittest.mock import patch

from tests.cv2_stub import install
install()

from gesture_control import app
from gesture_control.controller import GestureController
from tests.test_controller import hand


class CliSafetyTests(unittest.TestCase):
    def test_default_and_explicit_dry_run_select_noop_desktop_sink(self):
        for mode_args in ([], ["--dry-run"]):
            with self.subTest(mode_args=mode_args):
                args = app.build_parser().parse_args(mode_args)
                self.assertFalse(args.live)
                with (
                    patch.object(app, "NullDesktopSink") as dry_sink,
                    patch.object(app, "PyAutoGuiSink") as live_sink,
                ):
                    app._make_desktop_sink(args.live)
                dry_sink.assert_called_once_with()
                live_sink.assert_not_called()

    def test_noop_sink_stays_selected_after_arming_and_synthetic_pointer_update(self):
        args = app.build_parser().parse_args(["--dry-run"])
        with patch.object(app, "PyAutoGuiSink") as live_sink:
            sink = app._make_desktop_sink(args.live)
            controller = GestureController(sink, 1000, 800)
            controller.arm()
            controller.update([hand()], 0.0)
            self.assertIsInstance(sink, app.NullDesktopSink)
            live_sink.assert_not_called()

    def test_live_requires_the_fully_spelled_opt_in_flag(self):
        self.assertTrue(app.build_parser().parse_args(["--live"]).live)
        with self.assertRaises(SystemExit):
            app.build_parser().parse_args(["--liv"])

    def test_mode_flags_remain_mutually_exclusive(self):
        with self.assertRaises(SystemExit):
            app.build_parser().parse_args(["--live", "--dry-run"])


if __name__ == "__main__":
    unittest.main()
