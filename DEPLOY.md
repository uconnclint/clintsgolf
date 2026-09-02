# Deploying

The site is a **Cloudflare Pages** project named `mrmsgolf`, git-connected to
this repo. `main` is the Production branch, so **a push to `main` deploys.**

Live: https://mrmsgolf.mrmsgames.com — the Phaser game at `/`, the Three.js
remaster at `/three` (Pages strips the `.html`).

## The build configuration is load-bearing — do not let it drift

Pages → mrmsgolf → Settings → Builds & deployments:

| setting | value |
|---|---|
| Build command | `npm run build` |
| Build output directory | `dist` |
| Root directory | *(empty)* |

**Why this matters.** These were both empty twice, and each time Pages published
the **repository root** instead of `dist/`. The symptoms are specific and worth
recognising:

- `/` serves `<script type="module" src="/src/main.ts">` instead of
  `./assets/index-*.js`
- Cloudflare serves `.ts` as `video/mp2t`, so the browser refuses it as a module
  script and the game does not boot at all
- the whole source tree becomes publicly readable — `/package.json`,
  `/src/*.ts`, `/vite.config.ts`

A `wrangler pages deploy dist` fixes the symptom but **not the cause**: the next
push to `main` rebuilds from this config and breaks it again.

Verify any deploy:

```bash
curl -s https://mrmsgolf.mrmsgames.com/ | grep -o 'src="\./assets/[^"]*"'
# must print ./assets/index-*.js — never /src/main.ts

curl -s -o /dev/null -w '%{content_type}\n' https://mrmsgolf.mrmsgames.com/package.json
# must be text/html (the SPA fallback), never application/json
```

If a broken build did go out, note that Cloudflare caches those responses with
`s-maxage=604800` (7 days). Redeploying is not enough — purge the affected URLs
(Caching → Configuration → Purge), because the cached source files outlive the
fix.

## Manual deploy (emergency only)

```bash
npm run build
npx wrangler pages deploy dist --project-name mrmsgolf --branch main
```

## What `npm run build` gates on

`tsc` → `scripts/audit-levels.mjs` (140-hole fairness invariants) →
`scripts/verify-physics-port.mjs` (the 3D physics port must stay numerically
identical to the tuned original) → `vite build`. Any of them failing fails the
deploy, which is intentional.
