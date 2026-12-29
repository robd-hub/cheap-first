# AGENTS.md

Cheap First (https://cheapfirst.designimp.com): a cheap model answers, the answer is checked, and a premium model is called only when the check fails. For every coding agent in this repo.
This is the one-minute version. Read `CLAUDE.md` for the full guide (models, limits, published numbers, rules) and `HANDOVER.md` for where things stand.

## Stack

TypeScript on Node 22, run with `tsx`. No web framework: `api/` holds the Vercel functions, `src/` the logic, `scripts/build-site.ts` writes the results page.
Upstash Redis for keys and totals. Dolphin is the cheap model, SERV the checker and the premium model. `hybrid/` is a separate Vite app with its own `package.json` and tests.

## Run it

```bash
npm ci
npm run typecheck
npm test            # no API keys, calls no model
npm run build       # writes out/
```

CI runs these on every push. A new test file only runs once it is added to the `test` line in `package.json`.
`ask`, `latency`, `pilot`, `verify-test`, `reppo-sample` and the benchmark, tune and compare scripts call paid models: only with Rob's OK.

## Top 3 mistakes agents make here

1. **Writing claims by hand.** The site said "Frontier quality" against the repo's own rule (#48), and "Regraded each month" after that stopped (#53). Never write "same quality". Take figures from `data/public-benchmark.json` through `src/publicReport.ts`, and search the whole repo for the old wording when a fact changes.
2. **Adding a 13th file to `api/`.** It made the live deploy fail (#32, fixed in #33). `api/` is at 12: serve a new path from an existing function with a rewrite in `vercel.json`.
3. **Waiting on a slow model.** Answers sat behind a 10-second busy wait (#37), then took 80 to 96 seconds when Dolphin was slow (#54). Every model call needs a time limit and somewhere to go next, with a test in `src/speed.test.ts`.

## Done means

- Typecheck, tests and build pass and the change is in a PR. Rob merges; never merge or push to `main` yourself.
- After a merge, open the changed page or endpoint on https://cheapfirst.designimp.com and see a 200 with the change on it before you say it is live.
- If something still fails after 2 retries, stop and tell Rob why.

## Always

- No secrets in the repo, a PR or chat. Customer questions stay in the git-ignored `pilots/`.

## When an agent breaks something

Add one line here, in the same PR as the fix: what broke, the PR number, what to do instead.
