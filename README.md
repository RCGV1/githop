# GitHop

[Find your path on githop.app](https://githop.app/) · [How the algorithm works](docs/algorithm.md)

How many people connect you to Linus Torvalds? Pick any two GitHub usernames and GitHop looks for a short path through public activity. Open a step to inspect the evidence, then share a ticket or a transit map.

GitHop prefers fewer hops and uses the strength of the evidence to break ties. Shared files, code reviews and discussions can connect people in either direction. If Bo follows Alex, the search can travel from Alex to Bo. Shared stars never count. The graph is incomplete and a path cannot establish a personal relationship.

## Run locally

Use Node.js 24 and pnpm. No GitHub credentials are needed. Run these commands from the repository root.

```sh
node --test *.test.mjs
node build.mjs
pnpm dlx wrangler@4.175.0 d1 migrations apply DB --local
pnpm dlx wrangler@4.175.0 dev --local
```

Open the local URL printed by Wrangler. Browser searches may use your network’s GitHub API allowance. Tests use local fixtures.

### Sample data

The checkout starts with an empty graph. For featured routes and examples, optionally download the public graph and language summaries served to visitors. These local files are data and should stay out of commits.

```sh
curl -fsS https://githop.app/graph.json -o snapshot.json
curl -fsS https://githop.app/people -o people.json
node build.mjs
```

You can also supply a JSON array of profiles with a login in `a`, an array of `groups` and an array of `edges`. Each edge records two handles, a mode, a label and a GitHub-relative evidence path. See [ranking tests](ranking.test.mjs) for examples.

## Where things run

| Directory | Responsibility |
| --- | --- |
| [public](public/) | UI, browser search, evidence collection, route scoring and share images |
| [server](server/) | Public graph feed, optional verification, aggregate counts and contact form |
| [server/drizzle](server/drizzle/) | Ordered D1 migrations for an empty database |
| [worker.mjs](worker.mjs) | Cloudflare API routing, rate limits and scheduled inquiry cleanup |

Search runs in a browser Web Worker. Static assets, including the public graph, can be served directly by Cloudflare. The server accepts public source hints for independent verification when enabled. Browser-reported counts are approximate. They do not create graph edges.

## Hosting

Use your own D1 database, Worker name and rate limit namespaces. For production, copy wrangler.jsonc into an ignored deployment configuration and set your database ID. Leave verification disabled until you have set a request budget. Keep credentials in your hosting provider’s secret store. Review the privacy notice, analytics, support inbox and scheduled cleanup before deploying.

## Contributing

Include an offline test with changes to ranking, verification or counting. Avoid real search histories, private data and credentials in fixtures or issue reports. Contact the maintainer privately through [GitHop](https://githop.app/contact) about sensitive reports.

## License

Copyright 2026 Benjamin Faershtein. GitHop source code is distributed under the [GNU General Public License version 3 only](LICENSE) (SPDX identifier `GPL-3.0-only`). The bundled DM Sans font retains its [SIL Open Font License](public/OFL.txt). The code license does not cover third-party profile images, GitHub data or sponsor marks.

### Production release

The production host uses the same Worker and migrations as local development. Run `node production-config.mjs` with the production database identifier in `GITHOP_D1_ID` to generate the ignored Wrangler configuration for githop.app. It enables on-demand verification. Keep preview verification off. The cap is 500 server GitHub requests per UTC day per D1 database. A suggestion can cost one or two reads. GitHub may throttle earlier, especially without server-side OAuth. Browser discovery uses a separate allowance.

Build with the reviewed snapshot, run the tests and push the exact source to GitHub before deploying. The deployment configuration uses the githop.app domain and production D1. Use `pnpm dlx wrangler@4.175.0 deploy --config wrangler.production.json --dry-run` to validate it before release. Check `/hop-status` and the public feed after release. To pause checks, set GITHOP_VERIFY to off and redeploy. Existing verified evidence remains available until expiry.

Production uses the GitHop OAuth app for public GitHub reads. Configure `GITHUB_OAUTH_CLIENT_ID` and `GITHUB_OAUTH_CLIENT_SECRET` as encrypted Worker secrets on the production Worker. The beta has separate bindings. Never put their values in Wrangler configuration, frontend assets or Git. When uploading through the Workers API, include `keep_bindings: ["secret_text"]` in upload metadata.

Before and after publishing, check that both names appear as secrets in the production bindings. Without either value the verifier falls back to unauthenticated requests, which may exhaust the shared IP quota. An on-demand status alone only confirms verification is enabled. Check for a verified result in `/hop-status` after a new eligible suggestion, then confirm the evidence appears in `/hop-index` after the feed cache expires.

The six API paths in `assets.run_worker_first` must match `apiPaths` in `server/endpoints.mjs`. Keep the static `404.html` and `not_found_handling` together with that list. Direct Workers API uploads must forward both asset settings under `assets.config`. Verify a missing URL returns the GitHop HTML page with status 404 and that `/hop-status` returns JSON.

## Replay a public activity sample

After building with the public snapshot, stream one [GH Archive](https://www.gharchive.org/) hour into the offline benchmark. It makes no GitHub calls and prints only totals. Set `SKIP_OWNERS` to a comma-separated list of repository owners to exclude.

```sh
curl -fsSL https://data.gharchive.org/2021-09-14-10.json.gz | gzip -dc | node replay.mjs
```

The benchmark excludes previously indexed accounts and samples people seen on at most two threads in that hour. It uses the curated graph without supplemental archive imports. Independent reverse BFS finds which accounts can reach Linus using the graph plus all sampled public comments and merges. Up to 100 reachable accounts are selected in deterministic hash order. Each cold search sees only simulated GitHub responses for the requested activity. The baseline uses separate commenter and author searches. The comparison combines those searches and can spend the saved read on a participant. The archive depth measures consecutive archive links at the start of one shortest reference path for each baseline miss. The replay validates every returned hop and measures shortest paths against the reference graph.

This tests retrieval on a limited historical slice. It omits live follow lists, memberships, recent activity and the rest of GitHub history. Its success rate cannot be extrapolated to site traffic.


For disjoint batches, set `SAMPLE_OUT` to a new private file on the first run and `EXCLUDE_SAMPLE` to that file on the next. The optional files contain linkable hashes of public handles. Keep them outside the repository. To simulate shared evidence, set `REPLAY_FEED` to a local copy of the public hop index, or use an earlier, separate GH Archive hour as below. The simulation applies public comment and merger checks and keeps two passes of links near the packaged graph. It measures a fixed sample chosen before adding the feed. It does not upload anything or simulate D1 scheduling.

```sh
mkdir -p .private
curl -fsSL https://data.gharchive.org/2024-02-08-10.json.gz | gzip -dc | node replay-feed.mjs > .private/earlier.json
curl -fsSL https://data.gharchive.org/2024-02-08-11.json.gz | gzip -dc | REPLAY_FEED=.private/earlier.json node replay.mjs
```
