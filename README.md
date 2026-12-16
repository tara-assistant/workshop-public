# Public Workshop

Public source for Jihad's portfolio, Tara's work, demos, games and tools. Each project has its own README. The private repository has separate source and history.

- `portfolio/`: the website, reviewed project catalog and Pages builder.
- `demos/`: interactive explainers and prototypes, including the browser-only Signal FFT generator (`/sig-fft-generator/`).
- `games/`: browser games.
- `tools/trip-planner/`: the existing Trip Planner.
- `tools/gesture-control-poc/`: source-only experimental Windows webcam gesture-control POC; not part of the static portfolio build.

## Build and checks

Use Node.js 22 and Python 3.12. From the repository root:

```sh
node --test portfolio/release-inputs.test.mjs portfolio/build-pages.test.mjs
(cd tools/trip-planner && node --test)
node portfolio/build-pages.mjs
```

The build makes a fresh `dist/` containing the portfolio, favicon and only the catalogued browser files. It refuses to overwrite an existing output directory. A Python-only project may be linked to its source rather than hosted as a static app.

The `workshop-public` Cloudflare Pages project uses `node portfolio/build-pages.mjs` with output directory `dist`. Verify the production build and live route after each approved merge.

Original work is copyright © 2026 Jihad Karaki and licensed under the repository MIT License. Third-party notices are included with the relevant projects.
