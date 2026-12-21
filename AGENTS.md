# Repository guidelines

The conventions that can be checked are checks, and their failure messages say what to do. Before finishing, with the Node version in `.nvmrc`:

```bash
npm test
npm run build && npm run check
```

What follows is only what those cannot see.

- **Rebuild Worker.** `workers/monthly-rebuild/` is deployed by hand. A change to it, or to the files it bundles (`src/data/feed-rules.ts`, `xml.ts`, `excluded-name.mjs`), is live only after `npx wrangler deploy` is run in that folder; merging to `main` does not do it. Say so when you hand over such a change.
- **Test data.** Tests make their own feeds and images. Never commit a downloaded feed, email or newsletter graphic, as a fixture or otherwise.
- **Photographs.** Look at a photo before and after processing it. Crop in the file, not with CSS, and keep the people at the edges and in the front row of a group. Use Sharp or another deterministic tool: never regenerate or retouch a face. Size for the largest place the photo is shown on a high-density screen, without upscaling, and show it at its natural aspect ratio with `Image` or `Picture`, accurate `sizes` and real alt text. Photos Astro resizes go in `src/assets/`; files that need a stable address go in `public/images/`.
