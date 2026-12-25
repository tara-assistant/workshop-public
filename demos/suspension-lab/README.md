# Axle Studio: Suspension Lab

An interactive 3D quarter-car suspension demo. Run the wheel over a smooth road bump, adjust spring stiffness, damping, and speed, and compare chassis and wheel motion.

## Run locally

Serve this folder over HTTP; the page imports Three.js modules and is not intended to be opened as a `file://` URL.

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8765/>. On Windows, `py -m http.server 8765 --bind 127.0.0.1` also works. Stop the server with Ctrl+C.

No npm install or network access is needed to run the page. Three.js 0.188.0 and the addons it uses are included under `vendor/three/`; the upstream MIT license and provenance are in that folder. The local Node.js test suite uses only Node's built-in test runner:

```powershell
npm test -- --test-reporter=spec
```

## Controls

- **Spring stiffness:** 10 to 45 kN/m. The spring free length stays fixed, so stiffness changes both static sag and dynamic response.
- **Damper coefficient:** 300 to 3,500 N·s/m.
- **Vehicle speed:** 18 to 108 km/h; the display also shows metres per second.
- **Run bump:** start, pause, resume, or replay a six-second simulation. Space toggles run/pause.
- **Reset:** returns to the current spring rate's flat-road static equilibrium. The `R` key also resets.
- Drag the scene to orbit and use the scroll wheel to zoom.

Sliders can be changed while the simulation runs. A spring-rate change changes force immediately but does not teleport either mass. Displayed movement and the chart are relative to the selected spring rate's flat-road static equilibrium.

## Physical model

This is a two-degree-of-freedom passive quarter-car model with positive vertical displacement upward. The body coordinate `s` and wheel coordinate `u` are measured from the 25 kN/m reference setup's flat-road equilibrium. The road height at the wheel is `r`.

- Sprung mass: `m_s = 300 kg`; unsprung mass: `m_u = 40 kg`.
- Tire stiffness: `k_t = 200,000 N/m`; gravity: `g = 9.81 m/s^2`.
- Reference spring rate: `k_ref = 25,000 N/m`; reference spring deflection: `d_ref = m_s g / k_ref`.
- Static tire deflection: `d_t0 = (m_s + m_u) g / k_t`.
- Spring force on the body: `F_s = k_s [d_ref - (s - u)] - c_s (s_dot - u_dot)`.
- Tire normal force: `F_t = k_t max(0, d_t0 + r - u)`. The tire can unload but cannot pull on the road.
- Vertical equations: `m_s s_ddot = F_s - m_s g`; `m_u u_ddot = -F_s + F_t - m_u g`.

The bump is zero outside its 1.8 m length and is a smooth half-cosine inside it: `r(x) = H/2 [1 - cos(2 pi (x - x0)/L)]`, with height `H = 0.08 m`, start `x0 = 1.2 m`, and length `L = 1.8 m`. Speed converts simulation time to road distance. The equations are integrated with classical RK4 at a fixed `1/480 s` step, evaluating the continuous road profile at all four RK4 stages.

## Scope and limits

The rendered assembly is a stylized cutaway; the physics is one body corner and one wheel, not a complete vehicle. It has no tire damping, suspension travel stops, nonlinear spring/damper behavior, suspension kinematics, friction, pitch, roll, or lateral/longitudinal vehicle dynamics. It is an educational passive-suspension model, not a vehicle safety or tuning tool.

## Verification

`npm test -- --test-reporter=spec` currently runs eight checks: static preload and equilibrium, spring-rate-dependent sag, force change without position teleport when stiffness changes during a run, bump endpoints and peak, unilateral tire contact and free fall, damped free-response energy decay, a 1 Hz frequency-domain response benchmark, and fixed-step refinement through the bump transient.
