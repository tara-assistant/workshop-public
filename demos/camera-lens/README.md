# Lens Lab

An interactive 3D camera lens explainer with ray tracing. This is an illustrative optical design, not a calibrated simulator. It runs as a static browser app with WebGL.

From this directory, run `python -m http.server 8000` and open `http://localhost:8000/`. Run `node --test tests/optics.test.mjs` for the numerical ray checks.

Three.js is MIT licensed; Inter and Space Grotesk are distributed under the SIL Open Font License. The notices are included under `vendor/three/` and `fonts/licenses/`. See `ASSETS.md` for attribution and model limits.
