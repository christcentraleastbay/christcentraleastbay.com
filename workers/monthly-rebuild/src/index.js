// Rebuilds the christcentraleastbay site by calling its Workers Builds deploy
// hook, on the timers in wrangler.jsonc. The latest sermon and announcements
// (on the home page and the pages that share them), the coming Sundays in the
// Visit page's structured data and calendar files, and the Sunday schedule in
// effect are all worked out when the site is built, so it is built again
// every few hours whether or not anybody has pushed a change.
//
// It does not look at anything first. It used to: an hourly check read both
// feeds and the live home page and asked for a build only when the newest
// sermon or email was missing from it. That was ten times the code of a
// timer, with rules of its own to keep in step with the site's, for the sake
// of a few builds a day.
//
// A build that fails (a feed that is down, an email without graphics) deploys
// nothing, and the site that is live stays as it is. The next run tries again.
//
// (The Worker is still named "monthly-rebuild" because it began as a monthly
// rebuild.)
//
// DEPLOY_HOOK_URL is a secret (wrangler secret put DEPLOY_HOOK_URL).
// Never commit the URL: anyone who has it can trigger builds.

const HOOK_TIMEOUT_MS = 30000;

export default {
  async scheduled(controller, env) {
    if (!env.DEPLOY_HOOK_URL) {
      throw new Error("DEPLOY_HOOK_URL secret is not set");
    }

    const res = await fetch(env.DEPLOY_HOOK_URL, {
      method: "POST",
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
    const body = await res.text();

    if (!res.ok) {
      throw new Error(`Deploy hook returned ${res.status}: ${body}`);
    }

    console.log(`Rebuild triggered (${controller.cron ?? ""}): ${body}`);
  },
};
