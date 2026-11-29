# christcentraleastbay.com

An [Astro 7](https://astro.build/) static site deployed on
[Cloudflare Workers](https://developers.cloudflare.com/workers/) using
[Static Assets](https://developers.cloudflare.com/workers/static-assets/).

## Requirements

- Node.js 22.23.2+

## Editing the site

Styling uses [Tailwind CSS v4](https://tailwindcss.com/) (via `@tailwindcss/vite`);
theme tokens live in `src/styles/global.css`. Site-wide content — service times,
address, contact info, staff, and ministries — lives in `src/data/site.ts`; page
prose lives in `src/pages/*.astro`. Shared layout is in `src/layouts/BaseLayout.astro`
and `src/components/`.

Images and optimized video assets live in `public/images/` and `public/media/`;
Astro copies them into `dist/` during the build. Path-level redirects belong in
`public/_redirects`.

## Development

```bash
npm ci
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

## Cloudflare Workers deployment

Deployment is driven by [`wrangler.jsonc`](./wrangler.jsonc), which serves the
built `dist/` directory directly as an asset-only Worker. There is no application
Worker script.

Cloudflare Workers Builds is connected to the GitHub repository and uses:

- **Build command**: `npm run build`
- **Production deploy command**: `npx wrangler deploy`
- **Non-production preview command**: `npx wrangler versions upload`

Pushes to `main` build and deploy automatically; pull requests get preview URLs.
Pages are pre-rendered at build time and served as static assets from Cloudflare's edge.

A separate Worker in [`workers/monthly-rebuild/`](./workers/monthly-rebuild/)
rebuilds the site on the 1st of each month through a Workers Builds deploy hook,
so build-time content such as upcoming Sunday dates stays current. See its
README for setup.

The apex-to-`www` and HTTP-to-HTTPS redirects are configured as Cloudflare zone
rules. Site path redirects, such as `/give`, are version-controlled in
[`public/_redirects`](./public/_redirects).

Response headers are version-controlled in [`public/_headers`](./public/_headers):
site-wide security headers, a one-year immutable cache for the content-hashed
`/_astro/` build assets, and a 30-day cache for the unhashed files in
`/images/`, `/media/`, and the root favicons. HTML keeps Cloudflare's default
revalidate-on-every-visit caching. Because those unhashed files are cached for
30 days, rename a replaced image or video if returning visitors need to see it
immediately. Redirects are applied before headers, so `/give` still redirects
and the `Cache-Control` rules do not apply to it, but the site-wide `/*`
security headers are still added to the redirect response.
