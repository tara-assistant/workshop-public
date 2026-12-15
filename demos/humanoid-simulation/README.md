# Humanoid walk and turn

A browser replay of recorded MuJoCo runs showing a free-base biped walking and turning, with graphs and an actuator-cut comparison. The viewer replays recorded data; it does not run live physics. The gait uses an open-loop plan and joint-level control, not a demonstrated push-recovery controller.

From this directory, run `python -m http.server 8000` and open `http://localhost:8000/`. The source in `src/` and `tools/` can reproduce and check the simulation using Python and the dependencies in `requirements.txt` plus NumPy.

The viewer includes Three.js under its MIT license in `vendor/three/LICENSE`. MuJoCo is a separate dependency under Apache 2.0.
