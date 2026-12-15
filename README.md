# Public Workshop

Public source for Jihad's portfolio, Tara's work, demos, games and tools. Each project has its own README.

- `portfolio/`: the website and its deployment builder.
- `demos/`: interactive explainers and prototypes.
- `games/`: browser games.
- `tools/trip-planner/`: the existing Trip Planner.

## Build and checks

Use Node.js 22 and Python 3.12. From the repository root:

```sh
node --test portfolio/release-inputs.test.mjs portfolio/build-pages.test.mjs
(cd tools/trip-planner && node --test)
node portfolio/build-pages.mjs
```

The build makes a new `dist/` containing only catalogued browser files, the portfolio and compatibility assets. It refuses to overwrite an existing output directory. Project source remains in its own folder; a Python-only project may be linked to its source rather than hosted as a static app.

The `tools/app-hub/build-pages.mjs` entry point is temporarily retained solely to forward the existing Cloudflare build command to the new portfolio builder. It can be removed after the Pages build command is changed and verified.

Original work is copyright © 2026 Jihad Karaki and licensed under the repository MIT License. Third-party notices are included with the relevant projects.
