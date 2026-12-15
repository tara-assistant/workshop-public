"""Bounded numeric diagnostics only: no images, landmarks, disk or network I/O."""
from collections import deque
from math import ceil, isfinite


class Meter:
    CAPACITY = 256

    def __init__(self):
        self._camera = deque(maxlen=self.CAPACITY)
        self._loop = deque(maxlen=self.CAPACITY)
        self._results = deque(maxlen=self.CAPACITY)
        self.samples = {name: deque(maxlen=self.CAPACITY) for name in (
            "read_queue", "queue_start", "preprocess", "inference", "parse_publish",
            "completion_apply", "read_apply", "result_age")}
        self.camera_seen = 0
        self.camera_skipped = 0
        self.result_seen = 0
        self.result_skipped = 0
        self.stale_results = 0
        self.queue_replaced = 0
        self.queue_refused = 0
        self._camera_sequence = None
        self._result_sequence = None
        self.latest_capture = None
        self.latest_completion = None
        self._staged_result = None
        self._timed_result = None

    @staticmethod
    def _rate(times):
        if len(times) < 2 or times[-1] <= times[0]:
            return None
        return (len(times) - 1) / (times[-1] - times[0])

    def camera_frame(self, when, sequence=None):
        self._camera.append(when)
        self.camera_seen += 1
        if sequence is not None:
            if self._camera_sequence is not None:
                self.camera_skipped += max(0, sequence - self._camera_sequence - 1)
            self._camera_sequence = sequence

    def loop_tick(self, when):
        self._loop.append(when)

    @property
    def camera_fps(self):
        # Frames observed by the loop, not the driver/sensor frame rate.
        return self._rate(self._camera)

    @property
    def loop_fps(self):
        return self._rate(self._loop)

    def add(self, name, seconds):
        if isfinite(seconds) and seconds >= 0:
            self.samples[name].append(seconds * 1000)

    def percentiles(self, name):
        values = sorted(self.samples[name])
        if not values:
            return None, None
        return tuple(values[max(0, ceil(len(values) * q) - 1)] for q in (0.5, 0.95))

    @property
    def detect_ms(self):
        return self.percentiles("result_age")[0]

    @property
    def cursor_ms(self):
        return self.percentiles("read_apply")[0]

    def observe(self, sequence, captured, completed, now, fresh, timing=None):
        if sequence == self._result_sequence:
            return
        if self._result_sequence is not None:
            self.result_skipped += max(0, sequence - self._result_sequence - 1)
        self._result_sequence = sequence
        self.result_seen += 1
        self.stale_results += int(not fresh)
        self._results.append(completed)
        self.latest_capture, self.latest_completion = captured, completed
        self.detection(captured, completed, timing)

    def result(self, captured_at, completed_at, applied_at, timing=None):
        self.detection(captured_at, completed_at, timing)
        self.add("completion_apply", applied_at - completed_at)
        self.add("read_apply", applied_at - captured_at)

    def detection(self, captured_at, completed_at, timing=None):
        key = (captured_at, completed_at)
        if key != self._staged_result:
            self._staged_result = key
            self.add("result_age", completed_at - captured_at)
        if timing is not None and key != self._timed_result:
            self._timed_result = key
            submitted, started, infer_start, infer_end = timing
            for name, start, end in (
                ("read_queue", captured_at, submitted), ("queue_start", submitted, started),
                ("preprocess", started, infer_start), ("inference", infer_start, infer_end),
                ("parse_publish", infer_end, completed_at)):
                self.add(name, end - start)

    def snapshot(self, now):
        return {
            "p50_p95_ms": {name: self.percentiles(name) for name in self.samples},
            "loop_observed_camera_fps": self.camera_fps,
            "result_fps": self._rate(self._results), "loop_fps": self.loop_fps,
            "camera_seen": self.camera_seen, "camera_skipped_before_loop": self.camera_skipped,
            "result_seen": self.result_seen, "sequence_gaps_to_result": self.result_skipped,
            "stale_results": self.stale_results,
            "queue_replaced": self.queue_replaced, "queue_refused_attempts": self.queue_refused,
            "current_read_age_ms": None if self.latest_capture is None else max(0, now-self.latest_capture)*1000,
            "current_completion_age_ms": None if self.latest_completion is None else max(0, now-self.latest_completion)*1000,
        }
