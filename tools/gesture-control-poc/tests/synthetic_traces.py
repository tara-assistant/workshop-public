"""Reproducible offline traces. Run: python -B -m tests.synthetic_traces.

The baseline reconstructs the inspected original algorithms: High (0.8, 8),
no speed floor, stateless pose threshold, per-frame round, 120 ms rewind.
These numbers describe generated data, not a human, camera or Windows latency.
"""
import json
from statistics import mean, pstdev
from math import exp, sqrt
from random import Random

from gesture_control.controller import GestureController
from gesture_control.desktop import FractionalWheel
from gesture_control.filters import OneEuro2D, SMOOTHING_PRESETS
from gesture_control.geometry import Point, classify_hand
from tests.test_controller import RecordingSink, hand
from tests.test_geometry import make_hand


def filter_trace(hz, legacy):
    cutoff, beta = (0.8, 8.0) if legacy else SMOOTHING_PRESETS['high']
    def new():
        return OneEuro2D(cutoff, beta, speed_floor=0 if legacy else 0.03)
    f = new()
    rest = [f.update((0.5 + (0.002 if i % 2 else -0.002), 0.5), i/hz)[0]
            for i in range(hz*4)]
    settled = rest[hz:]
    jitter = (max(settled)-min(settled))*3440
    f = new()
    errors = []
    for i in range(hz*3):
        target = 0.2 + 0.2*i/hz
        value = f.update((target, 0.5), i/hz)[0]
        if i >= hz:
            errors.append((target-value)/0.2*1000)
    f = new()
    for i in range(hz):
        f.update((0.2, 0.5), i/hz)
    step_ms = None
    for i in range(hz):
        value = f.update((0.8, 0.5), 1+i/hz)[0]
        if value >= 0.74:
            step_ms = i/hz*1000
            break
    return {'rest_peak_to_peak_px_3440': round(jitter, 3),
            'ramp_equivalent_lag_ms': round(mean(errors), 3), 'step_t90_ms': round(step_ms, 3)}


def noise_benchmarks():
    """Matched seeded white and AR(1) inputs, equal expected stationary variance.

    AR(1) time constant 150 ms, sigma .002 normalized (~6.88 px at 3440).
    Six seconds, discard first second. No noise/human/hardware model is inferred.
    Moving target ramps at .08 units/s; signed mean lag includes noise bias.
    """
    rows = []
    for hz in (15, 30):
        for kind in ('white', 'correlated'):
            rng = Random(20261105)
            rho = exp(-1 / (hz * .15)) if kind == 'correlated' else 0.0
            value = rng.gauss(0, .002)
            noise = []
            for _ in range(6*hz):
                value = rho*value + sqrt(1-rho*rho)*rng.gauss(0, .002)
                noise.append(value)
            for moving in (False, True):
                speed = .08 if moving else 0.0
                metrics = {}
                for legacy in (True, False):
                    cutoff, beta = (.8, 8) if legacy else SMOOTHING_PRESETS['high']
                    f = OneEuro2D(cutoff, beta, speed_floor=0 if legacy else .03)
                    clean = OneEuro2D(cutoff, beta, speed_floor=0 if legacy else .03)
                    errors, clean_errors, inputs = [], [], []
                    for i, n in enumerate(noise):
                        target = .2 + speed*i/hz
                        filtered = f.update((target+n, .5), i/hz)[0]
                        noiseless = clean.update((target, .5), i/hz)[0]
                        if i >= hz:
                            errors.append(filtered-target)
                            clean_errors.append(noiseless-target)
                            inputs.append(n)
                    metrics['before' if legacy else 'current'] = {
                        'input_noise_rms_px': round(sqrt(mean(x*x for x in inputs))*3440, 3),
                        'tracking_rmse_px': round(sqrt(mean(x*x for x in errors))*3440, 3),
                        'error_sd_px': round(pstdev(errors)*3440, 3),
                        'error_peak_to_peak_px': round((max(errors)-min(errors))*3440, 3),
                        'signed_mean_lag_ms': round(-mean(errors)/speed*1000, 3) if moving else None,
                        'noiseless_mean_lag_ms': round(-mean(clean_errors)/speed*1000, 3) if moving else None,
                    }
                rows.append({'hz': hz, 'noise': kind, 'motion': 'ramp' if moving else 'stationary', **metrics})
    return rows


def pose_trace(legacy):
    previous = 'idle'
    modes = []
    for i in range(60):
        points = list(make_hand())
        points[8] = Point(points[8].x, points[6].y - (0.020 if i % 2 == 0 else 0.010))
        previous = classify_hand(points, False, previous='idle' if legacy else previous)
        modes.append(previous)
    return {'point_frames_of_60': modes.count('point'),
            'mode_transitions': sum(a != b for a, b in zip(modes, modes[1:]))}


def wheel_trace(gain, cap, legacy):
    wheel = FractionalWheel(cap)
    amounts = [round(0.002*gain) if legacy else wheel.step(0.002*gain) for _ in range(50)]
    return sum(amounts)


def pinch_trace():
    sink = RecordingSink()
    c = GestureController(sink, 3440, 1440, smoothing='high')
    c.arm()
    history = []
    for i in range(30):
        c.update([hand(x=0.3+i*0.005)], i/30)
        history.append((i/30, *c.last_uv))
    aimed = c.last_cursor[0]
    # The former rewind chose the latest history sample at least 120 ms old.
    old = [item for item in history if item[0] <= 1-0.12][-1]
    old_x = c.target.point(old[1], old[2], c.EDGE_INSET)[0]
    c.update([hand(x=0.445, pose='pinch')], 1.0)
    return {'before_reconstructed_rewind_px': aimed-old_x,
            'after_pinch_jump_px': c.last_cursor[0]-aimed}


def report():
    return {'scope': 'synthetic only; no camera, GUI, input or target-app acceptance measured',
            'seeded_noise_seed_20261105': noise_benchmarks(),
            'high_filter': {str(hz): {'before': filter_trace(hz, True), 'after': filter_trace(hz, False)}
                            for hz in (30, 60)},
            'pose_threshold_flicker': {'before': pose_trace(True), 'after': pose_trace(False)},
            'slow_scroll_ticks_50_steps': {'before': wheel_trace(100, 4, True), 'after': wheel_trace(100, 4, False)},
            'slow_zoom_ticks_50_steps': {'before': wheel_trace(60, 3, True), 'after': wheel_trace(60, 3, False)},
            'moving_pinch_anchor': pinch_trace()}


if __name__ == '__main__':
    print(json.dumps(report(), indent=2))
