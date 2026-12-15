import io
import sys
import unittest
from contextlib import redirect_stdout, redirect_stderr
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tests.cv2_stub import install
install()  # no native cv2 in offline checks

from gesture_control.app import _cleanup_application_resources, run
from gesture_control.geometry import ScreenRect
from gesture_control.monitors import Target


class ReleaseWarningController:
    def __init__(self, failures):
        self.failures_remaining = failures
        self.release_warning = None
        self.disarm_reasons = []

    def disarm(self, reason):
        self.disarm_reasons.append(reason)
        if self.failures_remaining:
            self.failures_remaining -= 1
            self.release_warning = "synthetic release failure"
        else:
            self.release_warning = None


class ShutdownCleanupTests(unittest.TestCase):
    def test_cleanup_attempts_every_resource_after_each_exception(self):
        controller = Mock()
        controller.release_warning = None
        controller.disarm.side_effect = RuntimeError("disarm failed")
        listener = Mock()
        listener.stop.side_effect = RuntimeError("stop failed")
        listener.join.side_effect = RuntimeError("join failed")
        worker = Mock()
        worker.close.side_effect = RuntimeError("worker close failed")
        camera = Mock()
        camera.close.side_effect = RuntimeError("camera close failed")
        cv2_module = Mock()
        cv2_module.destroyAllWindows.side_effect = RuntimeError("window close failed")

        with redirect_stderr(io.StringIO()):
            result = _cleanup_application_resources(
                controller, listener, worker, camera, cv2_module
            )

        self.assertFalse(result)
        controller.disarm.assert_called_once_with("Application closed")
        listener.stop.assert_called_once_with()
        listener.join.assert_called_once_with(timeout=1.0)
        worker.close.assert_called_once_with()
        camera.close.assert_called_once_with()
        cv2_module.destroyAllWindows.assert_called_once_with()

    def test_unresponsive_worker_or_camera_still_reports_failure_after_all_cleanup(self):
        controller = Mock()
        controller.release_warning = None
        listener = Mock()
        worker = Mock()
        worker.close.return_value = False
        camera = Mock()
        camera.close.return_value = False
        cv2_module = Mock()

        with redirect_stderr(io.StringIO()):
            result = _cleanup_application_resources(
                controller, listener, worker, camera, cv2_module
            )

        self.assertFalse(result)
        controller.disarm.assert_called_once_with("Application closed")
        listener.stop.assert_called_once_with()
        listener.join.assert_called_once_with(timeout=1.0)
        worker.close.assert_called_once_with()
        camera.close.assert_called_once_with()
        cv2_module.destroyAllWindows.assert_called_once_with()

    def test_successful_cleanup_returns_true(self):
        resources = [Mock() for _ in range(5)]
        controller, listener, worker, camera, cv2_module = resources
        controller.release_warning = None
        worker.close.return_value = True
        camera.close.return_value = True

        with redirect_stderr(io.StringIO()):
            result = _cleanup_application_resources(
                controller, listener, worker, camera, cv2_module
            )

        self.assertTrue(result)
        controller.disarm.assert_called_once_with("Application closed")
        listener.stop.assert_called_once_with()
        listener.join.assert_called_once_with(timeout=1.0)
        worker.close.assert_called_once_with()
        camera.close.assert_called_once_with()
        cv2_module.destroyAllWindows.assert_called_once_with()

    def test_shutdown_retries_release_once_and_reports_persistent_warning(self):
        controller = ReleaseWarningController(failures=2)
        listener, worker, camera, cv2_module = (Mock() for _ in range(4))
        worker.close.return_value = True
        camera.close.return_value = True
        errors = io.StringIO()

        with redirect_stderr(errors):
            result = _cleanup_application_resources(
                controller, listener, worker, camera, cv2_module
            )

        self.assertFalse(result)
        self.assertEqual(len(controller.disarm_reasons), 2)
        self.assertIn("Owned-input release remains unconfirmed", errors.getvalue())
        listener.stop.assert_called_once_with()
        listener.join.assert_called_once_with(timeout=1.0)
        worker.close.assert_called_once_with()
        camera.close.assert_called_once_with()
        cv2_module.destroyAllWindows.assert_called_once_with()

    def test_shutdown_succeeds_when_single_release_retry_clears_warning(self):
        controller = ReleaseWarningController(failures=1)
        listener, worker, camera, cv2_module = (Mock() for _ in range(4))
        worker.close.return_value = True
        camera.close.return_value = True
        errors = io.StringIO()

        with redirect_stderr(errors):
            result = _cleanup_application_resources(
                controller, listener, worker, camera, cv2_module
            )

        self.assertTrue(result)
        self.assertIsNone(controller.release_warning)
        self.assertEqual(len(controller.disarm_reasons), 2)
        self.assertIn("retrying", errors.getvalue())

    def test_esc_exit_code_includes_final_cleanup_failure(self):
        listener = Mock()
        listener.is_alive.return_value = True
        model_path = Mock()
        model_path.is_file.return_value = True
        fake_cv2 = Mock()
        fake_cv2.WINDOW_NORMAL = 0
        fake_cv2.WINDOW_KEEPRATIO = 0x00000000
        fake_cv2.WINDOW_GUI_NORMAL = 0x00000010

        def queue_quit(commands):
            commands.put("quit")
            return listener

        args = SimpleNamespace(live=False, model=model_path, camera=0)
        with (
            patch.dict(sys.modules, {"cv2": fake_cv2}),
            patch("gesture_control.app.set_per_monitor_dpi_awareness", return_value="test"),
            patch(
                "gesture_control.app.enumerate_monitors",
                return_value=[Target("DISPLAY1", ScreenRect(0, 0, 1000, 800), True)],
            ),
            patch("gesture_control.app.CameraReader") as camera_reader,
            patch("gesture_control.app.LandmarkWorker") as worker,
            patch("gesture_control.app._hotkey_listener", side_effect=queue_quit),
            patch("gesture_control.app._cleanup_application_resources", return_value=False) as cleanup,
            redirect_stdout(io.StringIO()),
        ):
            result = run(args)

        self.assertEqual(result, 1)
        camera_reader.assert_called_once_with(0, (1280, 720))
        worker.assert_called_once_with(model_path)
        cleanup.assert_called_once()


if __name__ == "__main__":
    unittest.main()
