# Earth to Mars round trip

An interactive, first-order visualization of an Earth to Mars round trip. Open `index.html` with a WebGL-capable browser and internet access. It loads Three.js 0.180.0 from jsDelivr; Three.js is distributed under the [MIT license](https://github.com/mrdoob/three.js/blob/r180/LICENSE).

The circular, coplanar orbit and ideal transfer model is illustrative, not an ephemeris or mission-design tool. It omits launch dates, real orbital eccentricity and inclination, finite burns, propulsion constraints and mission operations. Planet and vehicle sizes are exaggerated for clarity.

Play or pause the timeline, use the phase buttons to jump between mission stages, or select an object to follow. The page exposes `window.MARS_SIM_MODEL` and `window.MARS_SIM_DIAGNOSTICS()` for numerical checks.
