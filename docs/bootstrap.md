# Adding historical public links

Build from trusted, original [GH Archive](https://www.gharchive.org/) hourly event files. Save the filenames, checksums, code revision and snapshot revision with the release notes so another operator can reproduce the build. Use distinct hours for evaluation. The importer performs no network operations.

```sh
set -o pipefail
gzip -dc first-hour.json.gz second-hour.json.gz | node build.mjs --bootstrap
```

This generates the site and server reach index in `dist`. The source snapshot and D1 stay unchanged. The next ordinary `node build.mjs` rebuild drops the extra layer. Run the archive build last before packaging if a release should include it. Review the generated graph and exclude any unsuitable hours before publishing.

The importer reads organization-owned public issue comments and merged pull requests. It checks actor IDs, user types, repository, timestamp and artifact links. Conflicting IDs for a handle disqualify that handle within the batch. These checks assume trustworthy input files. Public handles and membership may change over time.

Each new link extends a path toward Linus or another featured account. The importer respects follow direction in the packaged graph and takes two expansion passes. It prioritizes routes to Linus, then candidates with more collaborators. Each new person receives one public artifact. The browser sees the two handles, activity type, public artifact link and archive hour. Comment bodies, titles, raw events and numeric user IDs are discarded.

The importer stops above 100,000 distinct candidate pairs. The extra serialized profiles take at most 240,000 bytes. Missing eligible links, more than 25 malformed relevant JSON rows or an oversized batch fail the build before replacing site assets. The importer reports the number of skipped malformed rows without printing their contents. Never deploy a failed build.

## Compare two builds

Save the prior graph, then use a separate set of activity hours to evaluate the new build. Keep the original curated snapshot fixed. The optional `REPLAY_FEED` file adds the same saved shared feed to both runs.

```sh
node build.mjs
mkdir -p .private
cp dist/site/graph.json .private/prior.json
gzip -dc seed*.json.gz | node build.mjs --bootstrap
gzip -dc evaluation*.json.gz | REPLAY_FULL=1 REPLAY_PRIOR_GRAPH=.private/prior.json node replay.mjs
```

The `packaged` totals compare current browser logic with and without the added archive layer. The evaluation cohort is selected from people outside the curated base whose path is possible using the evaluation hours. Results include accounts already covered by archival layers. Adjacent hours can include the same contributors, so these numbers cannot predict production success.

The local trial used seed hours 2023-06-14-10, 2025-04-24-13 and 2025-04-24-14 UTC. The separate evaluation hours were 2023-06-14-11 and 2025-04-24-15 UTC. After excluding previously sampled accounts and selected project owners, the same 540 accounts produced 365 hits before and 399 after. Seven previously successful searches returned a longer route, three got shorter, and none lost connectivity. The browser stopped on an earlier usable route in some cases. Simulated GitHub reads fell from 2,656 to 2,470. Replaying another snapshot or a different set of exclusions will give different totals.
