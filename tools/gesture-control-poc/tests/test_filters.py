import unittest

from gesture_control.filters import SMOOTHING_PRESETS, OneEuro2D


class OneEuroTests(unittest.TestCase):
    def make(self, preset="medium"):
        min_cutoff, beta = SMOOTHING_PRESETS[preset]
        return OneEuro2D(min_cutoff=min_cutoff, beta=beta)

    def test_first_sample_passes_through_and_constant_input_is_stable(self):
        f = self.make()
        self.assertEqual(f.update((0.3, 0.7), 0.0), (0.3, 0.7))
        for frame in range(1, 30):
            x, y = f.update((0.3, 0.7), frame / 30.0)
        self.assertAlmostEqual(x, 0.3)
        self.assertAlmostEqual(y, 0.7)

    def test_rest_jitter_is_strongly_reduced(self):
        f = self.make()
        outputs = []
        for frame in range(90):
            noise = 0.002 if frame % 2 else -0.002
            outputs.append(f.update((0.5 + noise, 0.5), frame / 30.0)[0])
        settled = outputs[30:]
        self.assertLess(max(settled) - min(settled), 0.004 / 2)

    def test_fast_motion_tracks_closely(self):
        f = self.make()
        last = None
        for frame in range(16):
            target = 0.2 + 0.6 * frame / 15.0
            last = f.update((target, 0.5), frame / 30.0)
        self.assertLess(abs(last[0] - 0.8), 0.08)

    def test_lower_smoothing_preset_lags_less(self):
        quick, steady = self.make("low"), self.make("high")
        q = s = None
        for frame in range(10):
            target = 0.2 + 0.05 * frame
            q = quick.update((target, 0.5), frame / 30.0)
            s = steady.update((target, 0.5), frame / 30.0)
        self.assertGreater(q[0], s[0])

    def test_reset_sets_value_and_same_timestamp_changes_nothing(self):
        f = self.make()
        f.reset((0.4, 0.6), 1.0)
        self.assertEqual(f.value, (0.4, 0.6))
        self.assertEqual(f.update((0.9, 0.9), 1.0), (0.4, 0.6))
        f.reset()
        self.assertIsNone(f.value)


if __name__ == "__main__":
    unittest.main()
