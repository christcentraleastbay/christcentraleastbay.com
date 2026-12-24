# Scheduled rebuild Worker

Calls the site's Workers Builds deploy hook every three hours, so that what
the site works out when it is built (the latest sermon, the newest
announcements, the coming Sundays, the service times) does not go stale. It
looks at nothing first: every run starts a build. The schedule is
`triggers.crons` in `wrangler.jsonc`, in UTC.

It was once a monthly rebuild. The name stays, because renaming a deployed
Worker would break its setup.

## Deploying

**Nothing here is deployed by merging to `main`.** A change to this folder or
to its cron triggers is live only after:

```bash
cd workers/monthly-rebuild
npx wrangler deploy
```

Until then the Worker that was deployed last goes on as it was.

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
  show a `Rebuild triggered` line for each run, and the site's build history
  shows the build it started.
- A new sermon or email that is still not on the site after three hours means
  the site's build is failing: see the build history, and "When a build fails
  for a feed" in the repository's README.
- `npx wrangler dev --test-scheduled`, then `http://localhost:8787/__scheduled`,
  runs it. **With the real secret available locally (in `.dev.vars`, say),
  that starts a real production build.**

Eight builds a day is about 240 a month. Workers Builds counts build minutes
against the plan's monthly allowance; if that ever runs short, make the
interval longer in `wrangler.jsonc` and deploy again.

On the Workers Free plan an account has 5 cron triggers, of which this Worker
uses 2.

The January 31 trigger is for the 2027 schedule change. Cron has no year, so
it fires every January 31; remove it once that change has gone out.
