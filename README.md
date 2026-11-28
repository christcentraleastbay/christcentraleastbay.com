# PR screenshot assets

Orphan branch for images used in pull request descriptions. These files are not part of the site build and should not be merged into `main`.

## Layout

`pr-<number>/<state>-before.png` and `pr-<number>/<state>-after.png`

Link them from a PR with a raw URL:

`https://raw.githubusercontent.com/christcentraleastbay/christcentraleastbay.com/pr-assets/pr-<number>/<file>.png`

## How to capture these (reuse for later PRs)

1. Serve `origin/main` and the PR branch with `astro preview` on two ports. Use a throwaway worktree for `main` so other checkouts are left alone. Do not change site source for this.
2. Capture matching viewports in headless Chrome (puppeteer-core, `deviceScaleFactor: 2`). Crop to the header or the region that changed.
3. When it helps, annotate the after shot (and the before shot) with a gold box and a short label, using Pillow or ImageMagick.
4. Commit only the final PNGs on this branch. In the PR body, use a before/after markdown table with `<img width="…">` tags and a one-line caption. Do not add screenshots to the PR branch's own diff.
5. Fetch the raw URLs and confirm they return 200 before finishing.
