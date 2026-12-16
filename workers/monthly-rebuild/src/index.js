// Rebuilds the christcentraleastbay site by calling its Workers Builds deploy
// hook. The latest announcements and latest sermon (on the home page and the
// pages that share them), the upcoming Sundays in the Visit page's structured
// data, and the Sunday schedule in effect are worked out at build time, so the
// site needs a fresh build now and then even when nobody pushes a change.
//
// The cron triggers are in wrangler.jsonc, and there are two kinds:
//
//   - A cron that runs every hour (its hour field is "*") is a content
//     check. It rebuilds only when the newest sermon recording or the newest
//     announcement is not on the live home page yet. See content-check.js.
//   - A cron that names a fixed time (the weekly one and the January 31 one)
//     always rebuilds.
//
// The kind is read from the cron expression itself, so a trigger can be
// added or moved in wrangler.jsonc without a change here.
//
// (The Worker is still named "monthly-rebuild" because it began as a monthly
// rebuild.)
//
// DEPLOY_HOOK_URL is a secret (wrangler secret put DEPLOY_HOOK_URL).
// Never commit the URL: anyone who has it can trigger builds.

import { contentCheck, isContentCheckCron } from "./content-check.js";

const HOOK_TIMEOUT_MS = 30000;

async function triggerRebuild(env, why) {
  const res = await fetch(env.DEPLOY_HOOK_URL, {
    method: "POST",
    signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
  });
  const body = await res.text();

  if (!res.ok) {
    throw new Error(`Deploy hook returned ${res.status}: ${body}`);
  }

  console.log(`Rebuild triggered (${why}): ${body}`);
}

export default {
  async scheduled(controller, env) {
    if (!env.DEPLOY_HOOK_URL) {
      throw new Error("DEPLOY_HOOK_URL secret is not set");
    }

    const cron = controller.cron ?? "";
    if (!isContentCheckCron(cron)) {
      await triggerRebuild(env, cron);
      return;
    }

    console.log(`Content check (${cron})`);
    const reason = await contentCheck(new Date(controller.scheduledTime ?? Date.now()));
    if (reason) {
      await triggerRebuild(env, `${cron}; ${reason}`);
    }
  },
};
