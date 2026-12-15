# Third-party notices

This source-only repository does not bundle Python packages or model weights. Packages listed in `requirements.txt` are installed separately; each distribution retains its own license and notices. The file pins package versions but not artifact hashes.

## Runtime packages

- **MediaPipe** is listed in `requirements.txt` and is distributed under Apache License 2.0. See [MediaPipe on PyPI](https://pypi.org/project/mediapipe/1.1.1/) for license and privacy information.
- **pynput** is listed in `requirements.txt`; its upstream distribution identifies LGPLv3 terms. See [pynput on PyPI](https://pypi.org/project/pynput/1.8.1/).
- **OpenCV**, **NumPy**, **Pillow**, and **PyAutoGUI** are also runtime dependencies. Consult their upstream license and notice files: [OpenCV](https://opencv.org/license/), [NumPy 1.26](https://numpy.org/doc/1.26/license.html), [Pillow 13.0.0](https://github.com/python-pillow/Pillow/blob/13.0.0/LICENSE), and [PyAutoGUI](https://github.com/asweigart/pyautogui/blob/master/LICENSE.txt).
- `requirements.txt` also pins transitive packages. Their own license and notice terms continue to apply; this project does not relicense them.

## Hand-landmarker model

`download_model.py` retrieves Google's Hand Landmarker task bundle from the versioned [Google Cloud Storage URL](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) and verifies this SHA-256 before replacing the local target:

```text
fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1
```

The model is not included in this repository. Its published [model card](https://huggingface.co/litert-community/MediaPipe-HandLandmarker-Full) identifies Apache-2.0 licensing; review the upstream terms before using a downloaded copy.

## One Euro filter attribution

`gesture_control/filters.py` implements a two-dimensional speed-adaptive smoothing filter based on the One Euro Filter described by Casiez, Roussel, and Vogel. See the [One Euro Filter project](https://gery.casiez.net/1euro/). The exact source-code derivation of this implementation has not been independently established; preserve any additional upstream terms if it is found to be adapted from a separately licensed implementation.
