// Decides where the build-time feed reads (feed.ts) get their data: from the
// live sources, or from the copies kept in src/data/snapshots/.
//
// Working on the site locally uses the snapshot, so `astro dev` and a local
// build neither wait for YouTube and Mailchimp nor depend on them. Everything
// else is live, and the rule is written to fail safe: the snapshot is used
// only when nothing in the environment looks like a CI or hosting build, so a
// production build with no flag set still reads the live feeds.
//
//   FEEDS=live      always live
//   FEEDS=snapshot  always the snapshot, and an error in a CI build
//   (unset)         live in a CI build, the snapshot otherwise
//
// This file imports nothing and uses only types that Node can strip, so
// astro.config.mjs and the tests can import it as it is.

export type FeedMode = 'live' | 'snapshot';

type Env = Record<string, string | undefined>;

// Cloudflare Workers Builds, which builds the production site, sets CI=true,
// WORKERS_CI=1 and WORKERS_CI_BRANCH, WORKERS_CI_COMMIT_SHA and
// WORKERS_CI_BUILD_UUID. Cloudflare Pages sets CI and CF_PAGES*. GitHub
// Actions sets CI and GITHUB_ACTIONS. Any one of them is enough.
const CI_NAMES = ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS'];
const CI_PREFIXES = ['WORKERS_CI', 'CF_PAGES'];

/** The names of the variables in `env` that mark a CI or hosting build, in alphabetical order. */
export function ciMarkers(env: Env): string[] {
  return Object.keys(env)
    .filter((name) => {
      const value = env[name]?.trim().toLowerCase();
      // "CI=false" and "CI=0" are how a CI variable is switched off by hand.
      if (!value || value === 'false' || value === '0') return false;
      return CI_NAMES.includes(name) || CI_PREFIXES.some((prefix) => name.startsWith(prefix));
    })
    .sort();
}

/**
 * The mode for an environment, and why, for the log. Throws if FEEDS is not a
 * mode, or asks for the snapshot in a CI build: a deployed site must never be
 * built from the snapshot without anyone noticing.
 */
export function resolveFeedMode(env: Env): { mode: FeedMode; reason: string } {
  const flag = env.FEEDS?.trim().toLowerCase() ?? '';
  const ci = ciMarkers(env);
  if (flag !== '' && flag !== 'live' && flag !== 'snapshot') {
    throw new Error(`FEEDS must be "live" or "snapshot", not "${env.FEEDS}".`);
  }
  if (flag === 'snapshot' && ci.length > 0) {
    throw new Error(
      `FEEDS=snapshot is not allowed in a CI or production build (${ci.join(', ')} is set): ` +
        'the site would be built from the feed snapshot in the repository, not from the live feeds. ' +
        'Remove FEEDS, or set FEEDS=live.',
    );
  }
  if (flag !== '') return { mode: flag, reason: `FEEDS=${flag}` };
  if (ci.length > 0) return { mode: 'live', reason: `CI build: ${ci.join(', ')} is set` };
  return { mode: 'snapshot', reason: 'local default: no CI variables are set' };
}
