# Gesture Control POC

An experimental Windows webcam proof of concept that maps a small set of hand gestures to mouse actions. It is not general-purpose PC control: it does not type arbitrary text, run commands, or manage files.

## Read this before running it

- **Dry-run is the default.** It uses a no-op desktop sink, so gestures do not move or click the real pointer. Dry-run still opens the webcam, displays its image, and starts a global keyboard listener.
- The global listener watches keyboard events to recognize F8, F9, Esc, and Ctrl+Alt+M (cycle monitor), Ctrl+Alt+= / Ctrl+Alt+- (resize the active box), and Ctrl+Alt+P (toggle the large camera view). Hotkeys may also reach the foreground application. The source does not implement general keystroke logging.
- **Live mode sends real input.** `--live` enables mouse movement, left/right clicks and holds, scrolling, and Ctrl+wheel zoom after you arm it with F8. It can affect the active application and can disrupt unsaved work. Use only a disposable target, keep a physical keyboard available, and do not use it with privileged applications or destructive dialogs.
- F9 requests disarming; Esc exits. If no input is held, losing the visible hand does **not** disarm by default; the app stays armed and a returning hand can resume pointer movement. Use F9 to disarm, or opt into `--lost-hand-disarm 2` to request auto-disarm after two seconds without a hand. When input is held, a processed no-hand result attempts release and disarms, but detection, loop processing, cleanup, and physical delivery have no hard deadline or guarantee. Stop immediately if input appears stuck.
- The application source processes camera frames in memory and contains no feature to record or upload them. Setup downloads Python packages and the hand-landmarker model. MediaPipe's published privacy notice states that usage and performance metrics may be sent to Google; the network behavior of every installed Windows dependency has not been independently verified. Do not treat this project as guaranteed offline or telemetry-free.
- This is a prototype, not a validated assistive or safety-critical input device. Hardware accuracy, real-world reliability, and runtime stability have not been established.

## Gestures

| Gesture | Intended action |
|---|---|
| Point with the index finger | Move the pointer inside the active box |
| Thumb and index pinch, then release | Left click |
| Hold that pinch | Hold the left button; move to drag |
| Thumb and middle-finger pinch | Right click; holding it supports right-drag |
| Two fingers extended, hand moving vertically | Scroll |
| Pinch with both hands, then spread or close them | Ctrl+wheel zoom in applications that support it |

The gesture recognizer assumes a palm-facing-camera pose with extended fingers generally pointing upward. Lighting, camera position, hand visibility, and frame rate affect detection. No accuracy or latency guarantee is made.

## Setup and safe preview

Requirements: Windows, 64-bit Python 3.12, a webcam, and network access for setup.

1. From this folder, run `setup.bat` explicitly. It creates `.venv`, installs the pinned package versions from `requirements.txt`, then downloads the hand-landmarker model and checks its SHA-256. Model weights are not included in this repository. Package versions are pinned, but package artifact hashes are not.
2. Start the explicit dry-run launcher:

   ```bat
   start_dry_run.bat
   ```

   To choose another camera index, run `start_poc.bat --dry-run --camera 1`.
3. Press Esc to close the preview. F8 does not enable real desktop input in dry-run.

`setup.bat` installs dependencies and downloads the model; it does not start the camera or the application.

## Live mode is opt-in

Only after reading the safety notes above, live mode can be started with:

```bat
start_poc.bat --live
```

The application starts disarmed. F8 toggles arming, F9 disarms, and Esc exits. Live control can affect whichever application is active. The global hotkeys may be delivered to that application too. Avoid unsaved work and privileged or destructive targets.

## Checks

From this folder, after setup:

```bat
.venv\Scripts\python.exe -B -m unittest discover -s tests -v
```

The automated suite uses synthetic traces and mocked components. It does not open a webcam or send real desktop input. These tests are not a substitute for supervised hardware validation.

## Source and licensing

The source in this folder is covered by the repository's MIT License, subject to the separate notices and terms described in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Third-party packages and model weights are installed or downloaded separately and are not included here.
