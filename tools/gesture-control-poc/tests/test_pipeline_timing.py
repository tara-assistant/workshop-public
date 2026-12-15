import queue
import sys
import types
import unittest
from unittest.mock import Mock, patch

import numpy as np

from tests.cv2_stub import install
install()
from gesture_control.app import _landmark_process_main, LandmarkWorker


class PipelineTimingTests(unittest.TestCase):
    def test_child_stage_timestamps_cover_preprocess_inference_and_parse(self):
        stop = Mock()
        stop.is_set.side_effect = [False, True]
        incoming = Mock()
        frame = np.zeros((4, 8, 3), dtype=np.uint8)
        incoming.get.return_value = (frame, 1.0, 7, 1.01)
        incoming.get_nowait.side_effect = queue.Empty
        outgoing = queue.Queue()
        mp = types.ModuleType('mediapipe')
        mp.Image = Mock()
        mp.ImageFormat = Mock(SRGB='fake')
        tasks = types.ModuleType('mediapipe.tasks')
        python = types.ModuleType('mediapipe.tasks.python')
        vision = types.ModuleType('mediapipe.tasks.python.vision')
        python.BaseOptions = Mock()
        python.vision = vision
        tasks.python = python
        mp.tasks = tasks
        vision.HandLandmarkerOptions = Mock()
        vision.RunningMode = Mock(VIDEO='fake')
        detector = Mock()
        detector.detect_for_video.return_value = Mock(hand_landmarks=[], handedness=[])
        vision.HandLandmarker = Mock()
        vision.HandLandmarker.create_from_options.return_value.__enter__ = Mock(return_value=detector)
        vision.HandLandmarker.create_from_options.return_value.__exit__ = Mock(return_value=False)
        with patch.dict(sys.modules, {'mediapipe': mp, 'mediapipe.tasks': tasks,
                                     'mediapipe.tasks.python': python,
                                     'mediapipe.tasks.python.vision': vision}), \
             patch('gesture_control.app.time.monotonic', side_effect=[1.02, 1.03, 1.07, 1.08]):
            _landmark_process_main('fake-model-never-opened', incoming, outgoing, stop)
        messages = []
        while not outgoing.empty():
            messages.append(outgoing.get_nowait())
        ok = [m for m in messages if m[0] == 'ok']
        self.assertEqual(ok, [('ok', 7, 1.0, 1.08, [], (1.01, 1.02, 1.03, 1.07))])
        detector.detect_for_video.assert_called_once()

    def test_poll_preserves_timing_and_newest_result(self):
        worker = LandmarkWorker.__new__(LandmarkWorker)
        worker._output = queue.Queue()
        worker._latest_result = None
        for seq in (1, 2):
            worker._output.put(('ok', seq, 1, 2, [], (1.1, 1.2, 1.3, 1.9)))
        self.assertEqual(worker.poll(), (2, 1, 2, [], (1.1, 1.2, 1.3, 1.9)))

    def test_poll_does_not_replace_newest_with_reordered_or_mutated_duplicate(self):
        worker = LandmarkWorker.__new__(LandmarkWorker)
        worker._output = queue.Queue()
        worker._latest_result = None
        for sequence, hands in ((2, ['newest']), (1, ['older']), (2, ['duplicate'])):
            worker._output.put(('ok', sequence, 1, 2, hands, None))
        self.assertEqual(worker.poll()[3], ['newest'])
