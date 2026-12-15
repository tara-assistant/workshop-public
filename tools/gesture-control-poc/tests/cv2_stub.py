"""Array-only cv2 stand-in. Native OpenCV is never imported by offline tests.

GUI and camera calls fail unless a test replaces this module with its own Mock.
This validates layout/flow, not OpenCV rendering or interpolation fidelity.
"""
import sys
import types
import numpy as np


def forbidden(*args, **kwargs):
    raise AssertionError('Camera/GUI access is forbidden in offline tests')


def resize(frame, size, **kwargs):
    w, h = size
    ys = np.minimum(frame.shape[0]-1, np.arange(h)*frame.shape[0]//h)
    xs = np.minimum(frame.shape[1]-1, np.arange(w)*frame.shape[1]//w)
    return frame[ys[:, None], xs[None, :]].copy()


def install():
    module = types.ModuleType('cv2')
    for name in ('INTER_AREA', 'INTER_LINEAR', 'FONT_HERSHEY_SIMPLEX', 'LINE_AA', 'COLOR_BGR2RGB'):
        setattr(module, name, 0)
    module.resize = resize
    module.flip = lambda frame, axis: frame[:, ::-1].copy()
    module.cvtColor = lambda frame, code: frame[..., ::-1].copy()
    for name in ('putText', 'rectangle', 'line', 'circle'):
        setattr(module, name, lambda *args, **kwargs: None)
    for name in ('VideoCapture', 'namedWindow', 'imshow', 'waitKey', 'destroyAllWindows'):
        setattr(module, name, forbidden)
    sys.modules['cv2'] = module
    return module
