// Rebuilds the christcentraleastbay site on a schedule by calling its
// Workers Builds deploy hook. The home page's latest announcements and
// latest sermon, the upcoming Sundays on the I'm New page, and the Sunday
// schedule in effect are worked out at build time, so the site needs a fresh
// build now and then even when nobody pushes a change. The cron triggers are
// in wrangler.jsonc.
//
// DEPLOY_HOOK_URL is a secret (wrangler secret put DEPLOY_HOOK_URL).
// Never commit the URL: anyone who has it can trigger builds.

export default {
  async scheduled(controller, env) {
    if (!env.DEPLOY_HOOK_URL) {
      throw new Error("DEPLOY_HOOK_URL secret is not set");
    }

    const res = await fetch(env.DEPLOY_HOOK_URL, { method: "POST" });
    const body = await res.text();

    if (!res.ok) {
      throw new Error(`Deploy hook returned ${res.status}: ${body}`);
    }

    console.log(`Rebuild triggered (${controller.cron}): ${body}`);
  },
};
