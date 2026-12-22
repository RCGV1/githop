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

## Extend an existing selection

Use the original curated snapshot and run both batches together. Keep the seed files in their original order. The second batch can reach people through the seed links. It cannot displace the original selections. A handle with a conflicting actor ID in the extension is excluded from new links. The 100,000-pair limit applies separately to each batch.

```sh
set -eo pipefail
umask 077
mkdir -p .private
extension=$(mktemp .private/extension.XXXXXX)
trap 'rm -f "$extension"' EXIT
gzip -dc extension*.json.gz > "$extension"
gzip -dc seed*.json.gz | node build.mjs --bootstrap --extend "$extension"
```

The expanded release used the three seed hours above and these additional UTC hours in order.

- 2020-11-12-17
- 2022-04-01-14
- 2022-10-17-16
- 2024-03-19-16
- 2024-05-09-15
- 2024-09-20-9
- 2025-02-19-18

The build stores the UTC hour, two handles and relative artifact URL for each link. It restores and compares every profile before writing the site. Both batches together must fit in 240,000 bytes. The 692 seed links and 2,091 additions used 239,967 bytes. The SHA-256 of the serialized archive array was `84e39f019170afe4287f823fef0d0b4834132a726923f49b354cc78c6d1ae2a4`.

Before the final merge shortcut and reload fixes, four disjoint historical cohorts included 3,033 accounts with known routes to Linus. With the shared feed held fixed, the seed build found 2,165 routes. The extended build with the extra shortcut check found 2,635. Of the previous matches, 43 became shorter and 39 became longer. Simulated browser reads fell from 14,229 to 13,481 overall and increased for 139 accounts. This comparison measures both the routing and data changes. It does not estimate the live success rate.

## Sample additional project communities

Use `--communities` with both previous inputs. Keep this third file separate from the evaluation data. It has its own 100,000-pair and 240,000-byte limits. All three inputs share the actor ID checks. The combined archive must fit in 480,000 bytes.

```sh
gzip -dc seed*.json.gz | node build.mjs --bootstrap --extend "$extension" --communities "$communities"
gzip -dc held-out*.json.gz | REPLAY_FULL=1 REPLAY_PRIOR_GRAPH=.private/prior.json \
  EXCLUDE_SAMPLE=.private/excluded-hashes REPLAY_FEED=.private/earlier.json node replay.mjs
```

Use the preceding two-batch graph as the prior graph. For this comparison the optional feed was frozen across runs. Exclusions are lowercase login SHA-256 digests, one per line. Keep them local. The same person may have multiple handles.

The selector first favors routes toward Linus. It ranks each organization's candidates by their number of distinct collaborators, then merge evidence and a stable pair key. It adds the rank within the organization to the number of existing artifacts for that organization and considers lower totals first. Only a checked comment or merge can create a link. The organization comes from the repository path and implies no membership.

### Offline trial

The additional UTC hours were 2023-01-18-5, 2023-07-26-15, 2023-09-12-19, 2024-02-08-12, 2024-06-11-21, 2024-12-03-8, 2025-03-27-3 and 2025-05-13-10. The new batch added 2,714 links and public artifacts from 412 previously unrepresented project owners. The compressed graph grew by about 73 KB.

The two evaluation sets used disjoint accounts outside the curated base, excluding prior test accounts and manually supplied examples. Every account scored had a path to Linus in a separate reverse search over the curated graph and held-out activity. Each batch pooled four UTC hours. The replay used only public organization-owned projects, retained observed replies in place of total comment counts and simulated empty follow and organization pages.

| Held-out hours | Prior | Expanded |
| --- | ---: | ---: |
| 2022-08-23-4, 2023-03-06-21, 2024-08-22-7, 2025-01-15-12 | 558/625 | 568/625 |
| 2021-11-16-19, 2022-07-06-11, 2024-10-09-16, 2025-07-17-6 | 592/639 | 599/639 |

Of 1,109 accounts absent from the expanded graph and feed (`unseen`), 996 previously reached Linus and 1,012 did after expansion. For 353 people whose sampled work was entirely under project owners missing from the original graph's public discussion and merge links (`newOrgs`), the count rose from 304 to 308. The subsets overlap.

No prior match disappeared. Fourteen routes shortened and sixteen lengthened. Browser reads fell from 5,625 to 5,436 overall, with ten accounts using more. Ranking the same additional input by the original collaborator rule produced identical route lengths and read counts, covering three fewer project owners. The evidence expansion explains the observed gain. These are historical results conditional on known reachability. They do not estimate the fraction of all GitHub users who can connect.

## Historical work across public repositories

The optional fourth input accepts raw GH Archive JSON lines. Pass it after the earlier three inputs to keep their selection stable. This stage is offline. It never sends hints to the service or reads the GitHub API.

The following command reproduces the input order for the December 2026 expansion. Use a private scratch directory because the raw archive contains personal data. Remove the scratch files after building. Set `seed`, `extension` and `communities` to the existing uncompressed input paths first.

```bash
set -eo pipefail
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
for hour in 2025-06-11-12 2025-07-18-19 2025-08-26-14 2025-09-04-10 2025-09-17-18 2025-09-22-7 2025-09-09-15
do
  curl -fsS "https://data.gharchive.org/$hour.json.gz" | gzip -dc >> "$scratch/work.jsonl"
done
node build.mjs --bootstrap --extend "$extension" --communities "$communities" \
  --history "$scratch/work.jsonl" < "$seed"
```

The importer checks distinct account IDs, repository identity, timestamps and artifact links. It accepts submitted approvals, changes requested and comments on PR reviews. A review links the reviewer to the PR author. A comment links the commenter to the thread author, including on a personal project. Neither implies a relationship with whoever owns the repository.

A commit trailer alone proves nothing about the person named in it. The co-author rule requires both accounts to push different commits to the same repository, each naming the other in a trailer. Each push actor must match the numeric GitHub noreply author identity. These are corroborated public claims, not signed proof of authorship. Only the artifact link, handles and hour enter the archive. Commit messages, email addresses and numeric IDs stay out of the published data.

This stage allows four passes, 100,000 candidate pairs and 600,000 additional bytes. It skips malformed records and aborts above 25 plus one per 5,000 candidate lines. The seven hours added 3,403 links across 600 project owners new to the archive and previously represented owners. That included 1,712 discussions, 1,393 reviews and 298 merges. No reciprocal commit qualified. The build skipped 70 malformed records. The archive grew from 5,497 to 8,900 links. The full graph grew by about 99 KB after gzip compression.

## Measuring live coverage

Keep two sample groups separate. Draw one from the public events feed without requiring collaboration. Draw the other from authors of recently updated public PRs with comments. A PR with a comment can still have only self-comments or automated responses. Exclude known test handles and automation, deduplicate across groups and order by a hash of the lowercase login before searching. Alternate groups under one hard request ceiling.

Use a fresh browser discovery cache per person and graph version, with an identical shared feed and enabled modes. Reuse each public API response across both versions of that person's search. Count both the logical requests per version and actual GitHub requests including sampling. Record only aggregate outcomes, hop counts and incomplete searches. Keep the new sample independent of archive selection. Report successes over all attempted accounts in each group, including misses. A small sample from either feed does not estimate coverage of GitHop visitors.

### Compressed input checksums

SHA-256 digests for the seven GH Archive files follow.

```text
8d9ea83b035785ed52ab10a35c11fe7576ba35df18d858bc4c8e9066a3616180  2025-06-11-12.json.gz
804f399d291c6201a33b3d4b9c333998988e5cff3248215fff275c43f7bec44a  2025-07-18-19.json.gz
5843a903fdbb28f84fea48c35c5f5f7f7db316b9351a9aaef0535fa84649512f  2025-08-26-14.json.gz
09e6acfabe45147a3d551c9d711eb67f20f8eb624c48c25b45939e6daa11c25f  2025-09-04-10.json.gz
57fc6f0892b16d6786b670b1018ae0150ea7c57a7b716c3192901e541b3bc29e  2025-09-17-18.json.gz
4490db7061085fb27f5e21a88b515547779d1f22e2eb70fd6d2621ba5bf8651a  2025-09-22-7.json.gz
0c170e8701c70eccc161ba879f38257488952e955b3ccba00f00ffa0af8531d4  2025-09-09-15.json.gz
```
