# Scheduled rebuild Worker

Calls the site's Workers Builds deploy hook, so that what the site works out
when it is built (the latest sermon, the newest announcements, the coming
Sundays, the service times) does not go stale. What it checks, how it retries
and how it avoids rebuilding in a loop are written in `src/content-check.js`
and held in place by `test/rebuild.test.js` (`npm test` at the repository's
root). The schedule is `triggers.crons` in `wrangler.jsonc`, in UTC: a `*` in
the hour field is a content check, a fixed hour always rebuilds.

It was once a monthly rebuild. The name stays, because renaming a deployed
Worker would break its setup.

## Deploying

**Nothing here is deployed by merging to `main`.** A change to this folder, to
its cron triggers, or to the files it bundles from the site (`src/data/feed-rules.ts`,
`xml.ts`, `excluded-name.mjs`) is live only after:

```bash
cd workers/monthly-rebuild
npx wrangler deploy
```

Until then the Worker goes on checking by the old rules.

## One-time setup

1. **Create the deploy hook.** In the Cloudflare dashboard: Workers & Pages >
   `christcentraleastbay` > Settings > Builds > Deploy Hooks. Name it
   `monthly-rebuild`, choose the `main` branch, and copy the URL.
2. **Deploy this Worker** (above).
3. **Store the hook URL as a secret**: `npx wrangler secret put DEPLOY_HOOK_URL`.

Never put the hook URL in code or config: anyone who has it can start builds.
If it leaks, delete the hook in the dashboard, create a new one, and store it
again.

## Checking it works

- The Worker's logs (Workers & Pages > `christcentraleastbay-monthly-rebuild`)
  show what each hourly run found and decided. A line such as
  `Sermon feed: could not be read (Error: HTTP 403), after 4 tries` every hour
  means YouTube, Mailchimp, or a security rule on the site's own zone is
  turning the Worker away. YouTube's feed does fail now and then; a run or two
  like that is normal.
- The same item reported missing day after day means the site's build is
  failing (see the build history), or this Worker was not redeployed after the
  last change to `src/data/feed-rules.ts`.
- `npx wrangler dev --test-scheduled`, then
  `http://localhost:8787/__scheduled?cron=37+*+*+*+*`, runs the content check
  against the real feeds and the real site; with no `cron` it rebuilds. **With
  the real secret available locally (in `.dev.vars`, say), either one can
  start a real production build.**

On the Workers Free plan an account has 5 cron triggers, of which this Worker
uses 3, and a cron run has 10 ms of CPU time. The check needs a few
milliseconds, most of it for the 1 MB announcement feed. Runs that end with a
CPU limit error mean it has outgrown that.

The January 31 trigger is for the 2027 schedule change. Cron has no year, so
it fires every January 31; remove it once that change has gone out.
