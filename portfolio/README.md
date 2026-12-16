# Portfolio

`index.html` is the public portfolio. `favicon.svg` is copied to the deployed site root. Project entries link to the existing Trip Planner, demos, games and source. `projects.json` lists the browser files included in the website build.

From the repository root, run `node portfolio/build-pages.mjs`. This creates a fresh `dist/` directory containing the portfolio, favicon and catalogued browser files, and refuses to overwrite an existing output directory. Run `node --test portfolio/release-inputs.test.mjs portfolio/build-pages.test.mjs` to check the input boundaries and exact deployment file list.
