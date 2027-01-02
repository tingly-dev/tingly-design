# @dc/score-bank

The sound bank soundtrack scores are drawn with: `score-bank.sf3`, a cut of MuseScore General, and `score-piano.sf3`, its piano pack. Both are MIT; the licence and credits are in `LICENSE.md`. Rebuild them with `scripts/build-score-bank.mjs` and `scripts/build-score-piano.mjs`, then update the sizes and SHA-256 in `index.js`. The test checks them.

This is a private workspace package and is never published. The bundle (the npm package) leaves the bank out by default. It goes in only with `pnpm bundle --with-score-bank`, which copies it into the bundle's `assets/`. When the server runs from source it reads the bank from here. Otherwise point `tools.scoreBank` in the config file at a folder that holds the two files. See `.design/optional-features.md`.
