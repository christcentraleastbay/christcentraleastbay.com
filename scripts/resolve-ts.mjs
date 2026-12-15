/**
 * Lets Node import the site's TypeScript data modules (src/data/*.ts) as they
 * are, for the snapshot script and the tests. Node already strips the types;
 * what it lacks is the rule Astro's bundler follows, that `./feed` means
 * `./feed.ts`. Import this file first, then load the modules with `import()`.
 */
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (err?.code !== 'ERR_MODULE_NOT_FOUND' || !/^\.{1,2}\//.test(specifier)) throw err;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
