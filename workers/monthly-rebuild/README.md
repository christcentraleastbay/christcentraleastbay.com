# Scheduled rebuild Worker

Some of the site's content is worked out when the site is built: the home page
lists the 4 latest announcements from the Mailchimp archive and shows the
latest sermon from the YouTube channel, and the I'm New page lists the next 12
Sundays. If nobody pushes to `main` for a while, these go stale. This tiny
Worker runs on Cron Triggers and calls the site's Workers Builds deploy hook,
which rebuilds and deploys `main`.

It began as a monthly rebuild and now runs weekly instead. The folder and the
Worker are still named `monthly-rebuild` because renaming a deployed Worker
would break its setup.

Cron times are UTC. It runs:

- **Every Thursday at 04:00 UTC** (`0 4 * * THU`), which is Wednesday evening in
  the Bay Area (8 PM PST, 9 PM PDT). The newsletter goes out on Wednesdays,
  so this picks up the new one for the home page's announcements. The same
  build picks up the latest sermon, if Sunday's recording has been uploaded by
  then; otherwise it appears with the next build. This weekly rebuild also
  keeps the Sunday dates (the next 12 Sundays on the I'm New page) current,
  so no separate monthly rebuild is needed.
- **January 31 at 09:00 UTC** (`0 9 31 1 *`), so the site is rebuilt early on
  Sunday, January 31, 2027, the day the church moves to two services. The
  build date decides which service times the site shows (see "Service schedule
  changes" in the root README). Cron has no year field, so this trigger also
  fires every later January 31. That is one extra, harmless rebuild a year,
  and the trigger can be removed once the 2027 change has gone out.

**New or changed cron triggers only take effect after this Worker is
redeployed** (`npx wrangler deploy` in this folder). Merging to `main` does
not redeploy it.

It is its own Worker, separate from the site. The site's build still uses the
root `wrangler.jsonc` and is unaffected by this folder.

## One-time setup

1. **Create the deploy hook.** In the Cloudflare dashboard, go to
   Workers & Pages > `christcentraleastbay` > Settings > Builds > Deploy Hooks.
   Name it `monthly-rebuild`, choose the `main` branch, select Create, and copy
   the URL.
2. **Deploy this Worker** from this folder:

   ```bash
   cd workers/monthly-rebuild
   npx wrangler deploy
   ```

3. **Store the hook URL as a secret** (paste it when prompted):

   ```bash
   npx wrangler secret put DEPLOY_HOOK_URL
   ```

Never put the hook URL in code or config. Anyone who has it can trigger
builds. If it leaks, delete the hook in the dashboard, create a new one, and
run `wrangler secret put` again.

## Checking it works

- In the dashboard's Deploy Hooks list, the hook shows when it was last
  triggered, and the site's build history marks those builds as started by
  a deploy hook.
- To test without waiting for the next trigger, run `npx wrangler dev --test-scheduled`
  here and open `http://localhost:8787/__scheduled`. Be aware that with the
  real secret available locally (for example in `.dev.vars`), this triggers a
  real production build.

## Changing the schedule

Edit `triggers.crons` in `wrangler.jsonc` (cron times are UTC), then run
`npx wrangler deploy` again from this folder. Merging to `main` does not
redeploy this Worker.
