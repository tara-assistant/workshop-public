# Third-party assets and data (camera-lens)

No raster images, video, 3D model files or AI-generated media are used. Every surface and texture is produced by code at load time.

| Item | Used for | Source and licence | Where | Notice kept |
|-|-|-|-|-|
| three.js 0.187.0 (build + addons OrbitControls, RoomEnvironment, Line2/LineSegments2/LineMaterial) | 3D rendering, orbit controls, thick ray lines, studio reflection environment | three.js authors, MIT | `vendor/three/` (LICENSE alongside) | yes: `vendor/three/LICENSE` |
| Inter (400, 600, latin woff2) | UI text | The Inter Project Authors via @fontsource/inter 5.3.0, SIL OFL 1.1 | `public/fonts/`, licence `public/fonts/licenses/Inter-OFL.txt` | yes |
| Space Grotesk (500, 700, latin woff2) | UI headings and numbers | The Space Grotesk Project Authors via @fontsource/space-grotesk 5.3.0, SIL OFL 1.1 | `public/fonts/`, licence `public/fonts/licenses/SpaceGrotesk-OFL.txt` | yes |
| Playwright 1.65.x | development-only screenshots and browser checks (not shipped) | Microsoft, Apache-2.0 | `node_modules/` (devDependency) | package licence |
| Optical glass nd / Vd values | dispersion model | Round catalogue-style values for common glasses (N-BK7 1.5168/64.17, N-SK16, N-LAK9, SF57, ...), typed into `src/optics.mjs`; facts, not a data sheet | `src/optics.mjs` GLASS_SOURCE | disclosed in UI and README |
| Lens prescription | geometry and tracer | Generated in this project by `tools/optimize.mjs` (illustrative, not a manufacturer design) | `src/prescriptions.mjs` | disclosed in UI and README |

The bundled font and Three.js notices are included with the project source.
