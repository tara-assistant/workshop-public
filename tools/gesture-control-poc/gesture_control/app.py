"""Windows webcam preview and gesture-control application."""

from __future__ import annotations

import argparse
import ctypes
import multiprocessing
import queue
import sys
import threading
import time
from .diagnostics import Meter
from pathlib import Path

from .console import BIG_VIDEO_WIDTH, Panel, click_command, compose, fit_video, region_at, state_key
from .controller import GestureController
from .desktop import NullDesktopSink, PyAutoGuiSink
from .filters import SMOOTHING_PRESETS
from .geometry import HandData, Point
from .results import MAX_RESULT_AGE, ResultGate
from .monitors import build_targets, choose_start, enumerate_monitors, set_per_monitor_dpi_awareness

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MODEL = ROOT / "models" / "hand_landmarker.task"
CAMERA_STALE_AFTER = 0.65
DEFAULT_CAMERA_SIZE = (1280, 720)
DEFAULT_PREVIEW_WIDTH = BIG_VIDEO_WIDTH
INFERENCE_WIDTH = 640  # frames are shrunk to this width before the detector sees them

# Ctrl+Alt chords act on the app only; they never create input. Keyed by Windows virtual-key code.
CHORD_COMMANDS = {  # M, =, -, P
    0x4D: "cycle_monitor", 0xBB: "box_larger", 0xBD: "box_smaller", 0x50: "toggle_video",
}


def chord_command(vk, ctrl: bool, alt: bool) -> str | None:
    """Map a pressed key plus held Ctrl and Alt to an app command, or None."""
    if vk is None or not (ctrl and alt):
        return None
    return CHORD_COMMANDS.get(vk)


def build_console_state(controller, live: bool, stale: bool, video_expanded: bool, detail: str = "") -> dict:
    """What the panel draws: plain values only, no handles and no input paths."""
    # Status/action labels identify simulation; retain loss and recovery reasons.
    # The panel renders the warning first, separately from this message.
    message = detail or controller.message
    return {
        "armed": controller.armed,
        "live": live,
        "mode": controller.mode,
        "message": message,
        "warning": controller.release_warning,
        "action": ("LIVE API " if live else "SIMULATED ") + (controller.feedback.last_failure or controller.feedback.last_action),
        "stale": stale,
        "hand_pref": controller.preferred_hand,
        "box_width": round(controller.box_width, 2),
        "smoothing": controller.smoothing_name,
        "video_expanded": video_expanded,
    }


def format_readout(meter: Meter, big: bool) -> str:
    p50, p95 = meter.percentiles("read_apply")
    pair = "--" if p50 is None else f"{p50:.0f}/{p95:.0f} ms"
    if not big:
        return f"read>apply {pair}"
    fps = meter.camera_fps
    return f"read>apply p50/p95 {pair} | observed camera {'--' if fps is None else f'{fps:.0f}'} fps"


class PanelRenderer:
    """Draws the panel off the control loop; the loop always shows the newest finished picture,
    so a slow render can never delay the cursor."""

    def __init__(self, panel: Panel) -> None:
        self._panel = panel
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._request = None
        self._requested_key = None
        self._result = None
        self._thread = threading.Thread(target=self._run, name="panel-renderer", daemon=True)
        self._thread.start()

    def request(self, key, state: dict, hover) -> None:
        with self._lock:
            if key == self._requested_key:
                return
            self._requested_key = key
            self._request = (key, dict(state), hover)
        self._wake.set()

    def latest(self):
        """(key, image, regions, slot) of the newest finished render, or None."""
        with self._lock:
            return self._result

    def _run(self) -> None:
        while not self._stop.is_set():
            self._wake.wait(0.5)
            self._wake.clear()
            with self._lock:
                request, self._request = self._request, None
            if request is None:
                continue
            key, state, hover = request
            try:
                image, regions, slot = self._panel.render(state, hover)
            except Exception:
                continue  # keep showing the last good panel
            with self._lock:
                self._result = (key, image, regions, slot)

    def close(self) -> None:
        self._stop.set()
        self._wake.set()
        self._thread.join(timeout=1.0)


def _timer_resolution(begin: bool) -> None:
    """Ask Windows for 1 ms timer ticks so the loop's waits are not rounded up to about 15 ms."""
    try:
        winmm = ctypes.windll.winmm
        (winmm.timeBeginPeriod if begin else winmm.timeEndPeriod)(1)
    except Exception:
        pass


def parse_inference_width(text: str) -> int:
    try:
        value = int(text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"expected a pixel width, got {text!r}") from exc
    if not 160 <= value <= 1920:
        raise argparse.ArgumentTypeError("inference width must be between 160 and 1920")
    return value


def parse_preview_width(text: str) -> int:
    try:
        value = int(text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"expected a pixel width, got {text!r}") from exc
    if not 160 <= value <= 7680:
        raise argparse.ArgumentTypeError("preview width must be between 160 and 7680")
    return value


def modifiers_really_down() -> bool:
    """True only if Ctrl and Alt are physically down now. Guards against a missed key-up
    (Ctrl+Alt+Del, Win+L, elevated window) leaving the tracked modifier set stale."""
    try:
        import ctypes

        get_state = ctypes.windll.user32.GetAsyncKeyState
        return bool(get_state(0x11) & 0x8000) and bool(get_state(0x12) & 0x8000)
    except Exception:
        return False  # cannot confirm: chords stay off


def parse_size(text: str) -> tuple[int, int]:
    try:
        width_text, height_text = text.lower().split("x", 1)
        width, height = int(width_text), int(height_text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"expected WIDTHxHEIGHT such as 1280x720, got {text!r}") from exc
    if not (160 <= width <= 3840 and 120 <= height <= 2160):
        raise argparse.ArgumentTypeError("camera size must be between 160x120 and 3840x2160")
    return width, height


class CameraReader:
    """Continuously retain only the newest frame; never write camera data to disk."""

    def __init__(self, camera_index: int, size: tuple[int, int] = DEFAULT_CAMERA_SIZE) -> None:
        import cv2

        self._cv2 = cv2
        self._capture = cv2.VideoCapture(camera_index, cv2.CAP_DSHOW)
        if not self._capture.isOpened():
            self._capture.release()
            self._capture = cv2.VideoCapture(camera_index)
        if not self._capture.isOpened():
            self._capture.release()
            raise RuntimeError(
                f"Could not open camera {camera_index}. Check Windows camera privacy settings or try --camera 1."
            )
        # MJPG lets most webcams deliver 720p at 30 fps; the driver may still pick the
        # nearest mode it supports, so the app always reads the real frame size.
        self._capture.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        self._capture.set(cv2.CAP_PROP_FRAME_WIDTH, size[0])
        self._capture.set(cv2.CAP_PROP_FRAME_HEIGHT, size[1])
        self._capture.set(cv2.CAP_PROP_FPS, 30)
        self._capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._frame = None
        self._captured_at: float | None = None
        self._sequence = 0
        self._error: str | None = None
        self._thread = threading.Thread(target=self._read_loop, name="camera-reader", daemon=True)
        self._thread.start()

    def _read_loop(self) -> None:
        try:
            while not self._stop.is_set():
                try:
                    ok, frame = self._capture.read()
                except Exception as exc:
                    with self._lock:
                        self._error = f"Camera read failed: {type(exc).__name__}"
                    time.sleep(0.05)
                    continue
                captured_at = time.monotonic()
                if not ok or frame is None:
                    with self._lock:
                        self._error = "Camera returned no frame"
                    time.sleep(0.02)
                    continue
                with self._lock:
                    self._frame = frame
                    self._captured_at = captured_at
                    self._sequence += 1
                    self._error = None
        finally:
            # Only the owner thread releases the capture, after read() has returned.
            self._capture.release()

    def latest(self):
        with self._lock:
            frame = self._frame  # replaced, never mutated, so no copy is needed
            return frame, self._captured_at, self._sequence, self._error

    def close(self) -> bool:
        self._stop.set()
        self._thread.join(timeout=2.0)
        return not self._thread.is_alive()


def _parse_hands(result, aspect: float = 1.0) -> list[HandData]:
    output: list[HandData] = []
    for index, landmarks in enumerate(result.hand_landmarks):
        label = "hand-1"
        if index < len(result.handedness) and result.handedness[index]:
            label = result.handedness[index][0].category_name or label
        points = tuple(Point(float(p.x), float(p.y)) for p in landmarks)
        output.append(HandData(label=label, points=points, aspect=aspect))
    return output


def _publish_worker_message(output_queue, message) -> None:
    try:
        output_queue.put_nowait(message)
    except queue.Full:
        try:
            output_queue.get_nowait()
        except queue.Empty:
            pass
        try:
            output_queue.put_nowait(message)
        except queue.Full:
            pass


def _landmark_process_main(model_path: str, input_queue, output_queue, stop_event) -> None:
    """Run inference in a child process so a native hang/crash cannot block F9."""
    try:
        _publish_worker_message(output_queue, ("status", "loading OpenCV"))
        import cv2
        _publish_worker_message(output_queue, ("status", "OpenCV loaded; loading MediaPipe"))
        import mediapipe as mp
        _publish_worker_message(output_queue, ("status", "MediaPipe imported; loading task API"))
        from mediapipe.tasks import python as mp_python
        from mediapipe.tasks.python import vision

        _publish_worker_message(output_queue, ("status", "runtime imported; loading hand model"))
        options = vision.HandLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_path=model_path),
            running_mode=vision.RunningMode.VIDEO,
            num_hands=2,
            min_hand_detection_confidence=0.55,
            min_hand_presence_confidence=0.55,
            min_tracking_confidence=0.50,
        )
        last_timestamp_ms = -1
        with vision.HandLandmarker.create_from_options(options) as landmarker:
            _publish_worker_message(output_queue, ("status", "hand model ready"))
            while not stop_event.is_set():
                try:
                    item = input_queue.get(timeout=0.05)
                except queue.Empty:
                    continue
                while item is not None:
                    try:
                        newer = input_queue.get_nowait()  # newest wins: skip frames that went stale
                    except queue.Empty:
                        break
                    item = newer
                if item is None:
                    break
                frame, captured_at, sequence, submitted_at = item
                started_at = time.monotonic()
                frame_aspect = frame.shape[1] / max(1, frame.shape[0])
                mirrored = cv2.flip(frame, 1)
                rgb = cv2.cvtColor(mirrored, cv2.COLOR_BGR2RGB)
                timestamp_ms = max(last_timestamp_ms + 1, int(captured_at * 1000))
                last_timestamp_ms = timestamp_ms
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                infer_start = time.monotonic()
                result = landmarker.detect_for_video(image, timestamp_ms)
                infer_end = time.monotonic()
                hands = _parse_hands(result, frame_aspect)
                message = ("ok", sequence, captured_at, time.monotonic(), hands,
                           (submitted_at, started_at, infer_start, infer_end))
                _publish_worker_message(output_queue, message)
    except BaseException as exc:
        _publish_worker_message(output_queue, ("error", f"{type(exc).__name__}: {exc}"))


class LandmarkWorker:
    """Spawn-isolated, latest-frame hand inference with bounded queues."""

    def __init__(self, model_path: Path) -> None:
        context = multiprocessing.get_context("spawn")
        self._input = context.Queue(maxsize=1)
        self._output = context.Queue(maxsize=4)
        self._stop = context.Event()
        self._process = context.Process(
            target=_landmark_process_main,
            args=(str(model_path), self._input, self._output, self._stop),
            name="hand-landmarker",
            daemon=True,
        )
        self._latest_result = None
        self.queue_replaced = 0
        self.queue_refused = 0
        self.error: str | None = None
        self.status = "starting"
        self._process.start()

    def submit(self, frame, captured_at: float, sequence: int) -> bool:
        item = (frame, captured_at, sequence, time.monotonic())
        try:
            self._input.put_nowait(item)
            return True
        except queue.Full:
            pass
        try:
            self._input.get_nowait()  # the waiting frame is older than this one: replace it
            self.queue_replaced = getattr(self, "queue_replaced", 0) + 1
        except queue.Empty:
            pass
        try:
            self._input.put_nowait(item)
            return True
        except queue.Full:
            self.queue_refused = getattr(self, "queue_refused", 0) + 1
            return False

    def poll(self):
        while True:
            try:
                message = self._output.get_nowait()
            except queue.Empty:
                break
            if message[0] == "error":
                self.error = message[1]
            elif message[0] == "status":
                self.status = message[1]
            else:
                _, sequence, captured_at, completed_at, hands, timing = message
                self.status = "inference ready"
                if self._latest_result is None or sequence > self._latest_result[0]:
                    self._latest_result = (sequence, captured_at, completed_at, hands, timing)
        return self._latest_result

    def is_alive(self) -> bool:
        return self._process.is_alive()

    @property
    def exit_code(self):
        return self._process.exitcode

    def close(self) -> bool:
        self._stop.set()
        try:
            self._input.put_nowait(None)
        except queue.Full:
            pass
        self._process.join(timeout=2.0)
        if self._process.is_alive():
            self._process.terminate()
            self._process.join(timeout=1.0)
        stopped = not self._process.is_alive()
        for channel in (self._input, self._output):
            try:
                channel.cancel_join_thread()
                channel.close()
            except Exception:
                pass
        return stopped


def _draw_skeleton(frame, hands: list[HandData], big: bool = True) -> None:
    import cv2

    connections = (
        (0, 1), (1, 2), (2, 3), (3, 4),
        (0, 5), (5, 6), (6, 7), (7, 8),
        (5, 9), (9, 10), (10, 11), (11, 12),
        (9, 13), (13, 14), (14, 15), (15, 16),
        (13, 17), (17, 18), (18, 19), (19, 20), (0, 17),
    )
    height, width = frame.shape[:2]
    colors = ((70, 220, 170), (240, 190, 80))
    thickness, radius = (2, 3) if big else (1, 2)
    for hand_index, hand in enumerate(hands):
        color = colors[hand_index % len(colors)]
        xy = [(round(point.x * width), round(point.y * height)) for point in hand.points]
        for start, end in connections:
            cv2.line(frame, xy[start], xy[end], color, thickness, cv2.LINE_AA)
        for x, y in xy:
            cv2.circle(frame, (x, y), radius, (245, 245, 245), -1, cv2.LINE_AA)


def _draw_box(frame, controller: GestureController, big: bool = True) -> None:
    """Draw the active box (the part of the camera view that maps to the monitor) and a
    ring where the cursor currently is inside it."""
    import cv2

    height, width = frame.shape[:2]
    box = controller.box
    x0, y0 = round(box.x0 * width), round(box.y0 * height)
    x1, y1 = round((box.x0 + box.width) * width), round((box.y0 + box.height) * height)
    cv2.rectangle(frame, (x0, y0), (x1, y1), (255, 200, 70), 1, cv2.LINE_AA)
    if big:
        cv2.putText(frame, "ACTIVE BOX", (x0 + 6, y1 - 8), cv2.FONT_HERSHEY_SIMPLEX,
                    0.42, (255, 200, 70), 1, cv2.LINE_AA)
    if controller.last_uv is not None:
        cx = x0 + round(controller.last_uv[0] * (x1 - x0))
        cy = y0 + round(controller.last_uv[1] * (y1 - y0))
        ring = 11 if big else 5
        cv2.circle(frame, (cx, cy), ring, (60, 230, 255), 2 if big else 1, cv2.LINE_AA)
        cv2.circle(frame, (cx, cy), 2 if big else 1, (60, 230, 255), -1, cv2.LINE_AA)


def _put_text(frame, text: str, org: tuple[int, int], scale: float, color) -> None:
    import cv2

    cv2.putText(frame, text, (org[0] + 1, org[1] + 1), cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), 2, cv2.LINE_AA)
    cv2.putText(frame, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, color, 1, cv2.LINE_AA)


def _draw_readout(frame, meter: Meter, controller: GestureController, live: bool, big: bool) -> None:
    """A LIVE/DRY RUN tag at the top and the speed readout at the bottom of the camera picture."""
    height = frame.shape[0]
    scale = 0.5 if big else 0.34
    tag, color = (("LIVE", (165, 255, 125)) if live else ("DRY RUN: NO MOUSE", (122, 213, 255)))
    _put_text(frame, tag, (8, 18 if big else 12), scale, color)
    line_y = height - (10 if big else 6)
    if big:
        snap = meter.snapshot(time.monotonic())
        lines = ["After read() only; not sensor-to-screen. p50/p95 ms (last 256 observed; apply: fresh only)"]
        for names in (("read_queue", "queue_start", "preprocess"), ("inference", "parse_publish", "completion_apply")):
            parts = []
            for name in names:
                a, b = snap["p50_p95_ms"][name]
                parts.append(f"{name} --" if a is None else f"{name} {a:.0f}/{b:.0f}")
            lines.append(" | ".join(parts))
        age = snap["current_read_age_ms"]
        completion_age = snap["current_completion_age_ms"]
        rate = snap["result_fps"]
        rate_text = "--" if rate is None else f"{rate:.1f}"
        age_text = "--" if age is None else f"{age:.0f}"
        completion_text = "--" if completion_age is None else f"{completion_age:.0f}"
        lines.append(f"result fps {rate_text}; read/completion age {age_text}/{completion_text} ms")
        lines.append(f"skip before loop {meter.camera_skipped}; result gaps {meter.result_skipped}; stale {meter.stale_results}; queue replace/refuse {meter.queue_replaced}/{meter.queue_refused}")
        for i, line in enumerate(lines):
            _put_text(frame, line, (8, line_y - (len(lines)-i)*18), 0.38, (225, 232, 240))
    _put_text(frame, format_readout(meter, big), (8, line_y), 0.42 if big else 0.32, (225, 232, 240))


def _hotkey_listener(commands: queue.SimpleQueue[str]):
    from pynput import keyboard

    held: set[object] = set()
    modifiers: set[object] = set()
    lock = threading.Lock()
    mapping = {
        keyboard.Key.f8: "toggle",
        keyboard.Key.f9: "disarm",
        keyboard.Key.esc: "quit",
    }
    ctrl_keys = {keyboard.Key.ctrl, keyboard.Key.ctrl_l, keyboard.Key.ctrl_r}
    alt_keys = {keyboard.Key.alt, keyboard.Key.alt_l, keyboard.Key.alt_r}

    def on_press(key):
        with lock:
            if key in ctrl_keys or key in alt_keys:
                modifiers.add(key)
                return
            command = mapping.get(key)
            token: object = key
            if command is None:
                vk = getattr(key, "vk", None)
                command = chord_command(vk, bool(modifiers & ctrl_keys), bool(modifiers & alt_keys))
                if command is not None and not modifiers_really_down():
                    modifiers.clear()  # stale modifiers: drop them and ignore this key
                    command = None
                token = ("chord", vk)
            if command is None:
                return
            if token not in held:
                held.add(token)
                commands.put(command)

    def on_release(key):
        with lock:
            modifiers.discard(key)
            held.discard(key)
            vk = getattr(key, "vk", None)
            if vk is not None:
                held.discard(("chord", vk))

    listener = keyboard.Listener(on_press=on_press, on_release=on_release)
    listener.start()
    try:
        listener.wait()
    except Exception as exc:
        listener.stop()
        raise RuntimeError(f"Global hotkey listener failed: {type(exc).__name__}: {exc}") from exc
    if not listener.is_alive():
        raise RuntimeError("Global hotkey listener stopped during startup")
    return listener


def _cleanup_application_resources(controller, listener, landmark_worker, camera, cv2_module) -> bool:
    """Attempt every shutdown action even when an earlier cleanup step fails."""
    cleanup_ok = True
    try:
        controller.disarm("Application closed")
    except Exception as exc:
        print(f"Controller cleanup failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        cleanup_ok = False

    release_warning = getattr(controller, "release_warning", None)
    if release_warning is not None:
        print(f"Input release failed during shutdown; retrying: {release_warning}", file=sys.stderr)
        try:
            controller.disarm("Retrying input release during shutdown")
        except Exception as exc:
            print(f"Input release retry failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            cleanup_ok = False
        release_warning = getattr(controller, "release_warning", None)
        if release_warning is not None:
            print(f"Owned-input release remains unconfirmed: {release_warning}", file=sys.stderr)
            cleanup_ok = False

    if listener is not None:
        try:
            listener.stop()
        except Exception as exc:
            print(f"Hotkey listener stop failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            cleanup_ok = False
        try:
            listener.join(timeout=1.0)
        except Exception as exc:
            print(f"Hotkey listener join failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            cleanup_ok = False

    if landmark_worker is not None:
        try:
            if not landmark_worker.close():
                print("Hand detector process required termination during cleanup.", file=sys.stderr)
                cleanup_ok = False
        except Exception as exc:
            print(f"Hand detector cleanup failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            cleanup_ok = False

    if camera is not None:
        try:
            if not camera.close():
                print("Camera read thread did not stop before shutdown.", file=sys.stderr)
                cleanup_ok = False
        except Exception as exc:
            print(f"Camera cleanup failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            cleanup_ok = False

    try:
        cv2_module.destroyAllWindows()
    except Exception as exc:
        print(f"Preview window cleanup failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        cleanup_ok = False
    return cleanup_ok


def _make_desktop_sink(live: bool) -> NullDesktopSink | PyAutoGuiSink:
    """Keep real OS input behind the explicit live-mode choice."""
    return PyAutoGuiSink() if live else NullDesktopSink()


def run(args: argparse.Namespace) -> int:
    import cv2

    if not args.model.is_file():
        print(f"Model not found: {args.model}", file=sys.stderr)
        print("Run `download_model.py` from this folder first.", file=sys.stderr)
        return 2

    # Per-monitor DPI awareness must be set before PyAutoGUI loads (it sets a weaker mode itself)
    # and before any window exists, so pixel coordinates are physical on every monitor.
    dpi_mode = set_per_monitor_dpi_awareness()
    targets = build_targets(enumerate_monitors())
    try:
        target_index = choose_start(targets, getattr(args, "monitor", "primary"))
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    start_target = targets[target_index]
    camera_size = getattr(args, "camera_size", DEFAULT_CAMERA_SIZE)
    preview_width = getattr(args, "preview_width", DEFAULT_PREVIEW_WIDTH)
    inference_width = getattr(args, "inference_width", INFERENCE_WIDTH)
    live = bool(args.live)

    sink = _make_desktop_sink(live)
    controller = GestureController(
        sink,
        start_target.rect.width,
        start_target.rect.height,
        preferred_hand=getattr(args, "hand", "right"),
        box_width=getattr(args, "box_width", 0.6),
        smoothing=getattr(args, "smoothing", "low"),
        lost_hand_disarm_seconds=(max(0.0, getattr(args, "lost_hand_disarm", 0.0)) or None),
    )
    controller.set_target(start_target.rect, start_target.name)
    camera = None
    landmark_worker = None
    listener = None
    commands: queue.SimpleQueue[str] = queue.SimpleQueue()
    window_name = "Gesture PC Control - " + ("LIVE" if live else "DRY RUN (no mouse input)")
    panel = Panel(getattr(args, "ui_scale", 1.0))
    renderer = None
    timer_raised = False
    expanded = bool(getattr(args, "video_expanded", False))
    meter = Meter()
    ui = {"x": -1, "y": -1, "click": None}
    regions: list = []
    slot = (0, 0, 1, 1)
    panel_image = None
    panel_key = None
    last_shape = None
    last_drawn_sequence = -1
    last_draw_time = 0.0
    last_visible_check = 0.0
    small_frame = None
    small_sequence = -1
    last_submitted_sequence = -1
    last_metered_sequence = -1
    result_gate = ResultGate()
    latest_result = None
    exit_code = 0
    quit_requested = False

    def on_mouse(event, x, y, _flags, _param):
        ui["x"], ui["y"] = x, y
        if event == cv2.EVENT_LBUTTONUP:
            ui["click"] = (x, y)

    try:
        _timer_resolution(True)
        timer_raised = True
        camera = CameraReader(args.camera, camera_size)
        landmark_worker = LandmarkWorker(args.model)
        listener = _hotkey_listener(commands)
        # Draw the first panel here, then hand later redraws to a background thread.
        panel_image, regions, slot = panel.render(build_console_state(controller, live, False, expanded), None)
        renderer = PanelRenderer(panel)
        # One resizable window. KEEPRATIO letterboxes so nothing is ever stretched.
        cv2.namedWindow(window_name, cv2.WINDOW_NORMAL | cv2.WINDOW_KEEPRATIO | cv2.WINDOW_GUI_NORMAL)
        cv2.setMouseCallback(window_name, on_mouse)
        primary = next((t for t in targets if t.primary and not t.is_all), targets[0])
        try:
            cv2.moveWindow(window_name, primary.rect.left + 16, primary.rect.top + 32)
        except Exception:
            pass
        print(f"DPI awareness: {dpi_mode}. Target: {start_target.describe()}.")
        print("Window open. F8 arms/toggles, F9 disarms, Esc exits. "
              "Ctrl+Alt+M cycles monitor, Ctrl+Alt+= / - resize the box, Ctrl+Alt+P opens/shrinks the camera view.")
        print("This run is " + ("LIVE: after F8 the mouse follows your hand" if live
                                else "a DRY RUN: no mouse events will be sent (use start_poc.bat --live only after reading README.md)") + ".")

        while True:
            if listener is not None and not listener.is_alive():
                controller.disarm("Hotkey listener stopped; input released")
                raise RuntimeError("Global hotkey listener stopped; live control is disabled")

            # Clicks and hover inside the window. A click can only become a whitelisted command.
            hover = region_at(regions, ui["x"], ui["y"]) if regions else None
            click, ui["click"] = ui["click"], None
            if click is not None and regions:
                clicked = click_command(region_at(regions, click[0], click[1]))
                if clicked is not None:
                    commands.put(clicked)

            while True:
                try:
                    command = commands.get_nowait()
                except queue.Empty:
                    break
                if command == "toggle_video":
                    controller.interrupt("Video layout changed; open pinch first")
                    expanded = not expanded
                elif command.startswith("hand:"):
                    controller.set_preferred_hand(command.split(":", 1)[1])
                elif command.startswith("smooth:"):
                    controller.set_smoothing(command.split(":", 1)[1])
                elif command == "toggle":
                    controller.toggle()
                elif command == "disarm":
                    controller.disarm("Disarmed by F9")
                elif command == "cycle_monitor":
                    target_index = (target_index + 1) % len(targets)
                    controller.set_target(targets[target_index].rect, targets[target_index].name)
                    print(f"Target: {targets[target_index].describe()}")
                elif command == "box_larger":
                    controller.adjust_box(controller.BOX_STEP)
                elif command == "box_smaller":
                    controller.adjust_box(-controller.BOX_STEP)
                elif command == "quit":
                    controller.disarm("Stopped by Esc")
                    quit_requested = True
                    break
                # A result captured before/during a command cannot affect the new state.
                # Include cleanup time; all clock comparisons use monotonic timestamps.
                result_gate.invalidate(time.monotonic())

            if quit_requested:
                break

            if landmark_worker is None or not landmark_worker.is_alive():
                controller.disarm("Hand detector stopped; input released")
                detail = landmark_worker.error if landmark_worker is not None else "Hand detector did not start"
                raise RuntimeError(detail or "Hand detector process exited")

            frame, captured_at, camera_sequence, camera_error = camera.latest()
            meter.loop_tick(time.monotonic())
            if frame is not None and camera_sequence != last_metered_sequence:
                controller.set_camera_aspect(frame.shape[1] / max(1, frame.shape[0]))
                meter.camera_frame(captured_at, camera_sequence)
                last_metered_sequence = camera_sequence
            if frame is not None and captured_at is not None and camera_sequence != last_submitted_sequence:
                if camera_sequence != small_sequence:
                    # The detector resizes to a small square anyway; sending fewer pixels is faster.
                    small_frame = frame if frame.shape[1] <= inference_width else fit_video(frame, inference_width)
                    small_sequence = camera_sequence
                if landmark_worker.submit(small_frame, captured_at, camera_sequence):
                    last_submitted_sequence = camera_sequence

            meter.queue_replaced = getattr(landmark_worker, "queue_replaced", 0)
            meter.queue_refused = getattr(landmark_worker, "queue_refused", 0)
            result = landmark_worker.poll()
            if result is not None and (latest_result is None or result[0] > latest_result[0]):
                latest_result = result
            now = time.monotonic()
            camera_fresh = captured_at is not None and 0 <= now - captured_at <= CAMERA_STALE_AFTER
            result_fresh = False
            if latest_result is not None:
                _, result_captured_at, result_completed_at, hands = latest_result[:4]
                result_fresh = (
                    camera_fresh and result_gate.fresh(result_captured_at, result_completed_at, now)
                )
                # Consume once on observation, including invalid/future samples.
                # Waiting through telemetry must not make a rejected sample valid.
                result_allowed = result_gate.accept(
                    latest_result[0], result_captured_at, result_completed_at, now)
                meter.observe(latest_result[0], result_captured_at, result_completed_at, now, result_fresh,
                              latest_result[4] if len(latest_result) > 4 else None)
                # Telemetry is synchronous and has no deadline. Recheck after it
                # returns instead of using the pre-telemetry age for input.
                now = time.monotonic()
                camera_fresh = captured_at is not None and 0 <= now - captured_at <= CAMERA_STALE_AFTER
                result_fresh = camera_fresh and result_gate.fresh(result_captured_at, result_completed_at, now)
                if result_fresh and result_allowed:
                    try:
                        controller.update(hands, now, sample_time=result_captured_at)
                    except Exception as exc:
                        controller.disarm(f"Control error: {type(exc).__name__}")
                        print(f"Control action stopped safely: {type(exc).__name__}: {exc}", file=sys.stderr)
                    meter.result(result_captured_at, result_completed_at, time.monotonic(),
                                 latest_result[4] if len(latest_result) > 4 else None)

            # Sink/telemetry calls can block too. On return, evaluate the watchdog
            # with a new clock reading before starting synchronous UI work.
            now = time.monotonic()
            camera_fresh = captured_at is not None and 0 <= now - captured_at <= CAMERA_STALE_AFTER
            result_fresh = latest_result is not None and result_gate.fresh(latest_result[1], latest_result[2], now)
            stale = not camera_fresh or not result_fresh
            if stale and controller.armed:
                controller.disarm("Camera or detector stalled; press F8 to rearm")

            # Draw only when something changed: a new camera frame, a panel change, or a hover.
            state = build_console_state(controller, live, stale, expanded,
                                        landmark_worker.error or camera_error or "")
            key = (state_key(state), hover)
            renderer.request(key, state, hover)
            finished = renderer.latest()
            panel_changed = finished is not None and finished[0] != panel_key
            if panel_changed:
                panel_key, panel_image, regions, slot = finished
            if panel_changed or camera_sequence != last_drawn_sequence or (frame is None and now - last_draw_time >= 0.25):
                display_hands = latest_result[3] if latest_result is not None and result_fresh else []

                def annotate(image, big, hands=display_hands):
                    _draw_skeleton(image, hands, big)
                    _draw_box(image, controller, big)
                    _draw_readout(image, meter, controller, live, big)

                canvas = compose(panel_image, slot, frame, expanded, annotate, big_width=preview_width, mirror=True)
                if canvas.shape != last_shape:
                    cv2.resizeWindow(window_name, canvas.shape[1], canvas.shape[0])
                    last_shape = canvas.shape
                cv2.imshow(window_name, canvas)
                last_drawn_sequence = camera_sequence
                last_draw_time = now
            if cv2.waitKey(2) & 0xFF == 27:
                controller.disarm("Stopped by Esc")
                break
            if last_shape is not None and now - last_visible_check >= 0.5:
                last_visible_check = now
                try:
                    visible = cv2.getWindowProperty(window_name, cv2.WND_PROP_VISIBLE)
                except Exception:
                    visible = 1
                if visible < 1:  # the window was closed with its X: stop, do not leave control running
                    controller.disarm("Window closed")
                    break
    except KeyboardInterrupt:
        controller.disarm("Stopped by Ctrl+C")
    except Exception as exc:
        controller.disarm(f"Stopped: {type(exc).__name__}")
        print(f"Gesture POC stopped safely: {type(exc).__name__}: {exc}", file=sys.stderr)
        exit_code = 1
    finally:
        if renderer is not None:
            renderer.close()
        if not _cleanup_application_resources(controller, listener, landmark_worker, camera, cv2):
            exit_code = 1
        if timer_raised:
            _timer_resolution(False)
    return exit_code


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Local webcam hand-gesture mouse-control POC", allow_abbrev=False
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--live", action="store_true", help="Allow mouse actions after pressing F8; starts disarmed")
    mode.add_argument("--dry-run", action="store_true", help="Preview and simulate gestures without mouse input (default)")
    parser.add_argument("--camera", type=int, default=0, help="OpenCV camera index (default: 0)")
    parser.add_argument("--camera-size", type=parse_size, default=DEFAULT_CAMERA_SIZE, metavar="WxH",
                        help="Requested camera mode (default: 1280x720; the driver may choose the nearest)")
    parser.add_argument("--lost-hand-disarm", type=float, default=0.0, metavar="SECONDS",
                        help="Disarm after no hand for this long; 0 (default) stays armed until F9. "
                             "A processed no-hand result attempts held-input release; there is no hard deadline.")
    parser.add_argument("--video-expanded", action="store_true",
                        help="Start with the large camera view open beside the panel (Ctrl+Alt+P toggles it)")
    parser.add_argument("--ui-scale", type=float, default=1.0, metavar="X",
                        help="Panel size multiplier, for high-DPI screens (default: 1.0)")
    parser.add_argument("--inference-width", type=parse_inference_width, default=INFERENCE_WIDTH, metavar="PX",
                        help="Shrink camera frames to this width before hand detection (default: 640)")
    parser.add_argument("--preview-width", type=parse_preview_width, default=DEFAULT_PREVIEW_WIDTH, metavar="PX",
                        help="Width of the expanded camera view in pixels; height follows the true aspect (default: 880)")
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL, help="Path to hand_landmarker.task")
    parser.add_argument("--hand", choices=("right", "left", "any"), default="right",
                        help="Preferred hand for the pointer; falls back to the other hand (default: right)")
    parser.add_argument("--monitor", default="primary", metavar="primary|all|N",
                        help="Starting target: the primary monitor, the whole desktop, or monitor N from --list-monitors")
    parser.add_argument("--box-width", type=float, default=0.6, metavar="0.3-0.9",
                        help="Active box width as a fraction of the camera frame (default: 0.6; smaller = less arm travel)")
    parser.add_argument("--smoothing", choices=tuple(SMOOTHING_PRESETS), default="low",
                        help="Cursor smoothing: low = quick, high = steady (default: low, the most responsive)")
    parser.add_argument("--list-monitors", action="store_true",
                        help="Print the detected monitors and exit; opens no camera and sends no input")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.list_monitors:
        mode = set_per_monitor_dpi_awareness()
        print(f"DPI awareness: {mode}")
        targets = build_targets(enumerate_monitors())
        number = 0
        for target in targets:
            if target.is_all:
                print(f"  all  {target.describe()}")
            else:
                number += 1
                print(f"  {number}  {target.describe()}{'  (primary)' if target.primary else ''}")
        return 0
    return run(args)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    raise SystemExit(main())
