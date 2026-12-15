# Repository Guidelines

## Leadership lists

- Keep the Directors, Elder/Elders, Deacons, and Ordained Deacons `people` arrays in `src/data/site.ts` alphabetized by displayed name (first name, then last name for ties), using English alphabetical order.
- Preserve this order when adding or changing names, and check each affected group before submitting. Keep the existing role order and pastor order unless explicitly asked to change them.

## Feed snapshots

- The home page's sermon and announcements come from YouTube and Mailchimp. `src/data/feed-mode.ts` decides where they are read from: `live`, or the `snapshot` committed in `src/data/snapshots/`. `npm run dev` and a local `npm run build` use the snapshot and need no network. `FEEDS=live` or `FEEDS=snapshot` before the command overrides the choice.
- Production must stay live. A build is live whenever a CI variable is set (`CI`, `CONTINUOUS_INTEGRATION`, `GITHUB_ACTIONS`, or any name starting with `WORKERS_CI` or `CF_PAGES`; Cloudflare Workers Builds sets `CI` and `WORKERS_CI*`), and `FEEDS=snapshot` in such a build fails it on purpose. Do not weaken either rule, and do not set `FEEDS` in CI or in the Workers Builds settings.
- Read external data only through `fetchFeed` and `fetchFile` in `src/data/feed.ts`, never with `fetch` directly, so that both modes cover it.
- Do not edit the files in `src/data/snapshots/` by hand. `npm run snapshot:refresh` rewrites them from the live sources, and leaves them alone if a read or a check fails. Run it when local work needs newer content, and after changing what the feed code reads or how; not routinely, because each run with new graphics adds about 1 MB to the repository. Commit the whole folder together.
- Use `FEEDS=live npm run build` to check a change against the real feeds, and `npm test` for the mode rules and the snapshot.

## Image assets

- Commit web-ready assets only. Keep camera originals, RAW files, and full-resolution source photos outside the repository, including its Git history.
- Inspect photos before processing. Bake the intended crop into the image file before resizing and encoding; do not use CSS cropping as a substitute for preparing the asset. Preserve the people at the edges and in the front row of group photos.
- Use deterministic image tools (such as Sharp) for cropping, resizing, and format conversion of real photographs. Preserve people's appearance; do not regenerate or retouch faces.
- Prefer WebP for photographs. Preserve SVG for vector artwork and use PNG when lossless detail or compatibility requires it.
- Size images for their largest intended display, allowing for high-density screens. Avoid upscaling. Aim for no more than 2800 pixels wide and less than 1 MiB per committed photo; use smaller sizes when practical. Document the reason if an asset needs to exceed these targets.
- Start with WebP quality 80–90, then inspect the result, especially faces and small details. Strip unnecessary metadata from published images.
- Use descriptive, lowercase, hyphenated filenames. Put optimized sources in `src/assets/` when using Astro's image pipeline; use `public/images/` for assets served directly at stable URLs. Do not commit generated `dist/` images.
- Use Astro's `Image` or `Picture` components for responsive sizes where appropriate. Provide accurate `sizes`, intrinsic dimensions, and meaningful alt text (or empty alt text for purely decorative images). Lazy-load below-the-fold images.
- Display prepared photos at their natural aspect ratio. Larger-photo links should also use optimized assets and preserve the intended crop.
- Before submitting image changes, inspect the final asset, run `npm run build` with the Node version in `.nvmrc`, and check generated image dimensions and file sizes. Confirm that only intended web assets are included in the diff.
