# How GitHop finds a path

GitHop finds the fewest hops between two accounts in a sample of public GitHub activity. A hop connects two accounts. Searching for yourself gives zero hops. A direct connection takes one. There is no six-hop cutoff.

## A worked example

Suppose Alex reviewed Bo’s pull request and Lin follows Bo. GitHop can go from Alex to Bo through the review and from Bo to Lin through the follow. The reverse search can give a different answer.

```text
Alex ←→ Bo  →  Lin      2 hops
Alex ←→ Cy ←→ Dee ←→ Lin      3 hops
```

Even if Dee has reviewed hundreds of Lin’s changes, the two-hop path wins. If Cy also reviewed Lin’s code, the path through Cy would tie on distance. With one review per pair, its cost would be 1,150 + 1,150 = 2,300. The route through Bo costs 1,150 + 2,150 = 3,300. GitHop would choose Cy.

## What creates a connection

A vertex is a GitHub username, compared in lowercase. GitHop filters deleted accounts and known automation. These filters are imperfect, and username changes can make older evidence stale. The graph is mixed because some links work in both directions and others work in one.

Work links run both ways. Evidence can come from coauthoring a commit, editing the same line or file, reviewing or merging a pull request, commenting on someone else’s PR or issue, or merging a PR that closes another person’s issue. A tag needs a later comment from the tagged person in the same thread. That timing alone cannot establish what they replied to.

Public membership in the same organization works both ways. It shows affiliation. Two edits to a file may be years apart. Neither kind of link proves the people met.

A follow runs from the person followed to the follower. If Lin follows Bo, GitHop permits `Bo → Lin`. Bo following Lin alone cannot take Bo to Lin. Stars, shared interests and contributing to the same repository alone never qualify.

## Where the data comes from

A build-time snapshot supplies featured accounts and indexed collaborators. It includes historical evidence such as line edits and issue fixes. The build also saves routes from featured accounts to Torvalds for quick first loads. Other searches run in a browser Web Worker.

The shared work index starts with a curated snapshot. A manual import samples up to 100 public discussions per approved contributor in a designated organization. GitHop checks the contributor’s numeric account ID and public search results. It keeps the thread author, commenter, GitHub IDs and thread URL. A search match is evidence of participation, without an independent check of each comment. A SHA-256 digest identifies the published graph update. The digest cannot establish who worked together.

The browser downloads the same small index for everyone. When both accounts have shared coverage or are featured, the browser first tries to join the links already on hand. If one verified sample links Alex to Bo and a second links Bo to Cy, the graph can answer Alex to Cy without anyone previously searching for that pair. For a multi-hop match the browser also checks unexpired local evidence for the endpoints. When the best route still takes at least three hops and an endpoint has only one known direct neighbor in the archived edge sample, it can inspect one follow page and one discussion page for that endpoint. For a long cached route, GitHop also checks for a saved follow link through a merge partner. When a first collaborator leads to a route of six or more hops, a qualifying merge in another project can still use the remaining two fallback reads. At the start it checks followers. At the destination it checks who the destination follows. If the route still takes five or more hops, a combined search for authored and commented work can lead to one additional check of a pull request or discussion. For routes of six hops or more with no suitable authored item, that check can instead sample a collaborator’s discussions. It stops after finding a direct link and keeps the existing route if the service is unavailable. The result is shortest within the evidence sampled, and other public activity can still be missing. A missing update falls back to the packaged sample. Reading the index never triggers a GitHub crawl. Evidence can come from a public discussion, merge, follow list or organization roster. A browser can join a newly discovered follower to this evidence even on its first search. The index contains no submitted routes or leaderboard counts.

## Offline discussion coverage

GitHop combines its existing public comment samples with a sample of public IssueCommentEvent records from GH Archive (https://www.gharchive.org/). The launch sample uses selected hours from June through December 2026. Each discussion link points to an actual comment. The importer checks the actor, thread, repository and comment URL, filters known automation and skips duplicate threads for the same two people. It keeps only connections within two expansion passes of the packaged network. It discards comment text and titles. These historical records may be stale and are separate from live checks against GitHub. Their presence never awards leaderboard points. The optional archive build also includes public pull request merges checked against archive records and follows two waves of collaboration out from people who already reach a featured account. Each added account gets one public link. A second batch can extend the first using the same selection rules. The browser reconstructs labels from the public links. These batches share a 240 KB budget. An optional third batch can add up to 240 KB of evidence, prioritizing project owners with fewer indexed discussions or merges. Sharing a project owner never creates a connection. The sample can still miss stronger or shorter links.

An optional fourth batch adds historical comments and merges from public repositories, including personal projects, and submitted PR reviews. GitHop checks the reviewer against the event actor and links to the review itself. For co-authorship it requires separate pushes in the same repository by both accounts, each crediting the other using matching numeric GitHub noreply identities. The importer discards messages and addresses. It can expand four steps from the previous index within an additional 600 KB. These links enter the downloadable graph and the server’s reachability index. They do not count as visits or leaderboard activity.

## How searches extend the index

With contributions enabled, a manual search can suggest one public GitHub resource. The browser prioritizes missing links on the route, including intermediate steps. On a miss it can use a public organization, a follower or work found during discovery. The browser sends at most three distinct suggestions per UTC day. With contributions enabled, a tab remembers up to 32 public resources from complete misses. When another search misses it favors recurring leads. Counts stay in memory, clear on opt-out and never accompany the suggestion.

A suggestion identifies a thread, organization, public membership list or a single account’s followers or following list. To check Alex → Bo → Lin, the browser can suggest Bo’s following list. GitHub can confirm that Bo follows Alex. The browser excludes both search fields from account suggestions and omits the route, visitor ID and referrer. Public activity and timing may still reveal participants. Connector counts arrive separately and never establish a connection.

One public roster request can verify up to 100 memberships. GitHop keeps the group together and expands it during search. For a follow list the server first checks the account type and login, then reads up to 100 followers or followed accounts. It filters known automation and self-links. An absent account on the first page does not establish that a connection is missing.

GitHop checks the thread with GitHub. One request identifies the author and, for a merged PR, the person who merged it. A second request can verify up to 100 issue comments on the same thread. The server accepts distinct author–commenter links and author–merger links. Two commenters alone do not get a link. Review comments, later pages, private activity and unverified browser claims are excluded. Organization suggestions instead use one page of up to 100 public events to find issue and PR comments.

The server deduplicates suggestions and keeps at most 256 active pending items. Each incoming suggestion can trigger one job at least 30 seconds after the previous job started. The site reserves the maximum cost of that job before contacting GitHub and refunds unused calls. The shared cap is 500 verification requests per UTC day, including failed reads. Every three minutes a scheduled job can process one waiting item under the same reservation. Network and server errors pause checks for five minutes. GitHub rate limits pause them for at least one hour or until GitHub’s reset time, whichever comes later. The status page at `/hop-status` reports the latest outcome and a minimum wait in minutes when work remains. The wait is not a scheduled run time.

When no work is queued, the production Worker can check one public resource every six minutes. Both OAuth bindings must be present. The allowance accrues across each UTC day. Background work stops when total server usage reaches 300 of 500 requests. This leaves at least 200 for demand, and demand can use all 500 if needed. A separate claim prevents duplicate runs in one six-minute window. The Worker reserves the full cost before making a request and honors GitHub backoff. Set `GITHOP_IDLE` to `off` to disable background work.

The build ranks people who already reach Linus by observed outgoing follows and distinct collaborators. It ranks public organizations by known members and work. A weekly rotation samples following lists, public membership and organization events. When multiple verified threads show a disconnected collaborator working with different people, the Worker can look for a follower who already connects to the network. It never infers a link from ranking. Only verified GitHub responses enter the shared feed. Background samples expire after seven days, fill space after demand-driven samples and never submit searches or award leaderboard points. The allocation on `/hop-status` reports the cap, reserve and actual reads.

To choose the next job, GitHop estimates how many ordered account pairs one new participant could connect, per reserved request. At build time it groups accounts connected by two-way work and memberships, then counts reachable people upstream and downstream along directed follows. A new follower can be reached by the anchor’s upstream group. A new followed account can reach its downstream group. A new public member can connect both ways. For a thread, the strongest indexed contributor in that repository supplies a rough estimate. Unknown groups start with one person per direction. The server computes log₂(1 + estimated gain per call) and adds three points per day waiting. A reverse walk from Linus and the other featured accounts adds four points for a connection to Linus and two for another featured account. The server updates these labels using verified profiles in the shared feed. It never accepts labels or scores from browsers.

The queue favors the category with the lowest fraction of its daily target used, then the highest scoring job within that category. The daily targets are 250 requests for work or memberships near a known route, 150 for checking whom a connected collaborator follows, 75 for exploratory work and 25 for rechecking useful evidence on its last day. Unused capacity can go to new evidence. Rechecks can only run with pending work. A verified discussion may nominate one newly connected participant’s following list. When no new account connects, the server also looks for recurring gaps among the people in that discussion. A candidate must be disconnected from every featured account in the current reach estimate and appear with at least two different collaborators across at least two verified threads. GitHop can nominate one such person’s followers for an outward link. If no recurring candidate qualifies, an isolated pull request with two distinct verified participants besides the author can nominate the repository owner’s followers when that owner personally replied or merged it. Only one follow list can be nominated per job. More distinct collaborators and threads raise priority within the exploration budget, up to four points. Repeated submissions add no weight. A follow list cannot trigger another expansion. This direction is useful because someone followed by a connected collaborator can reach that collaborator. A suggestion alone never adds evidence. Actual gains depend on overlap, new participants and changes since the last build.

The server retains up to 12 distinct discussion links per sample for 30 days. Public rosters and follow lists expire after seven days, as do empty and pending suggestions. The browser requests `/hop-index?v=2`. Each roster or directed follow page sends one common handle and a list of peers. Discussion rows keep the two handles, evidence type, path and public comment number when applicable. Browsers rebuild labels and links locally. The compact feed considers up to 1,024 samples per category (older tabs use the legacy limit of 384 discussion samples and 256 list samples), preferring recent data and then estimated gain multiplied by the number of records. Whole samples must fit within separate size budgets of 640 KB and 860 KB. The active record count on /hop-status includes all unexpired learned evidence in the database, including overlapping evidence and items outside this smaller feed. The curated snapshot is counted separately. Browser workers pick up changes on their next index load after caches expire.

For each endpoint outside the featured list, the browser requests up to 100 followers at the start or 100 accounts followed by the destination, 100 public organizations, 100 discussions and 100 recent public events. The browser starts discovery for both live endpoints together. The request queue serializes GitHub reads and the graph merges results in endpoint order. Each live endpoint uses one GitHub advanced search combining `commenter:LOGIN OR author:LOGIN`. Threads the person authored are leads only. Both searches reuse unexpired discussion samples. The combined 100-item page can omit comments by prolific authors. The discussion link pairs the commenter with the author. Two commenters alone do not get a link.

If GitHub rejects an endpoint’s discussion lookup and no route has surfaced, the browser can spend two existing fallback reads on one endpoint. It searches public thread text for the handle and keeps only issues or pull requests whose GitHub author matches the account. It favors merged work and then higher comment counts. The second read checks actual replies to the thread or verifies the merge. If the route is missing or longer than three hops, a third fallback read can check work in another repository, including an unmerged pull request. A mention alone never creates a connection. The browser marks the search as partial internally and avoids caching a complete miss. A rejected search does not establish whether an account is private.

For a route longer than three hops between two ordinary accounts, GitHop can spend one unused read on a follow neighbor who also worked with an endpoint. It favors more distinct threads. From the starting side it checks the neighbor’s followers. From the destination side it checks whom the neighbor follows. The browser searches the combined graph again and keeps the verified route if the extra lookup fails.

When a complete initial search already finds a path of five hops or fewer, GitHop can skip the event pass. This leaves room in the average request budget to examine longer routes. A shorter link visible only in recent events can still be missed.

The event pass selects at most one eligible closed or merged PR outside the author’s own repositories, preferring a merge event. It checks the merge, author and public base repository, then records the merger and up to 15 file paths for the author. If the endpoint merged someone else’s PR, the same detail response can establish a review link without crediting the merger for file edits. A recent push alone creates no link.

When the first search misses, GitHop shares a ceiling of three fallback requests across both endpoints. The first two slots cover evidence lookups. The third can rank followers or help inspect a discussion. The search can join public organization rosters through previously unindexed members. It alternates contacts from both ends and can search a collaborator’s discussions. If a discussion contact is available, it reserves one lookup for that route. Contacts with more distinct discussions come first. When the next contacts are tied on distinct work, GitHop prefers a different repository owner for the second lookup. When an isolated author reaches a route of six or more hops through an archived respondent, GitHop can spend up to two saved reads checking the respondent’s other discussions for a shortcut. An unsuccessful probe keeps the existing route. Six is a threshold for investigating detours, never a maximum path length. A missed route can still exist in unexamined activity.

When both ordinary endpoints have directed follow leads, the browser reserves a fallback slot to extend the less connected side. It prefers the side with fewer indexed contacts, then the smaller list. It checks one previously unindexed neighbor if available. If the first page fails to connect, the other side can use a spare slot, preserving the last read for a usable discussion. For an existing path of at least five hops, a single extra page can also shorten the route if no shared-work contact was available. A follow is always traversed from the person followed to the follower.

Two cases change how GitHop spends those requests when only one endpoint needs discovery and reviews and social links are enabled.

- When the first collaborator leads nowhere and the next has just one discussion, GitHop can spend the last two reads on another project. It looks for at least two merged PRs by the endpoint in a project where they also commented on someone else’s work, excluding their own repositories and projects already shared with the first contact. It verifies the most discussed qualifying PR, then checks the merger’s followers for a live source or their following list for a live destination. A missing or invalid merger sends the last read back to the second collaborator.
- When a complete discussion page reveals only authored work and there are no followers or public memberships, GitHop skips recent events. It can use that read to follow a verified respondent into another thread, another collaborator’s work or a correctly directed follow list. This can miss a connection visible only in recent events. A full page keeps the normal event check.

Before discovery, the browser can join unexpired work, directed follows and public organization memberships across its cache of 64 samples. Each follow must agree with the account and direction of the page that supplied it. If two copies of the same follower page disagree, GitHop uses the newer observation, including an empty page. Search leads alone never count as evidence. Before spending the fallback budget, GitHop also checks existing discussion samples for up to 100 contacts from the two ends and the leading discussion contact of each cached follower. This step uses no network requests. A previously searched follower can supply a bridge even outside the live shortlist. A new browser may miss the same path. When a new search still has no path and the starting account’s cached follower list is at least five minutes old, the browser can fetch that page again and recompute the path once. An existing route skips this extra check. Only the separate verification process can add shared links.

If those checks leave a lookup unused and the route is still missing, GitHop can try a follower of the starting account or someone followed by the destination. The direction matters. A follower of the destination would point away from it. The shortlist uses up to eight eligible people, alternating the two ends in API order, subject to a query length cap. A previously loaded discussion sample gets priority. A single candidate needs no ranking request.

When a saved route to a featured account takes five or more hops and the other endpoint has learned links, the browser can check that endpoint’s current public activity. At six or more hops through a learned follow, it can check the adjacent person’s directed follow page. A saved follow by itself does not describe the rest of that person’s network. When live discovery reaches a featured account through an archived or learned neighbor, it can spend up to two remaining fallback reads looking for shortcuts. GitHop stops this pass below six hops and preserves the existing route on a miss.

When one endpoint is featured, the browser sometimes finds exactly one collaborator and no usable follow leads. If a discussion is still available to verify, GitHop can use the collaborator lookup to check that person’s followers from the starting side or whom they follow from the destination side. This can find a new route through the collaborator, but may miss a connection visible only in their other discussions. The original discussion remains available for a separate participant check.

When one endpoint is featured and one contact lookup remains, GitHop checks the next directed follow page. From the source it checks a follower’s followers. From the destination it checks whom a followed account follows. With a single lead, GitHop can still inspect a discussion on a miss. With several leads, it uses the ranking request for the first page and can spend the contact lookup on a second distinct person outside the index. It stops when it finds a path shorter than six hops. If the first account is missing or there is no second unindexed contact, the remaining lookup can check discussion activity. This trade can miss a link visible only in the first contact’s discussions.

For other searches with multiple uncached candidates, one public search counts authors among up to 100 recently updated merged PRs. The highest count determines whose discussions to check. PR volume alone adds no edge. With a second lookup available, GitHop can check the opposite side or that person’s most frequent eligible discussion contact. The shortlist and cache can affect which paths are found.

If the path is still missing, GitHop can spend unused slots on one public discussion. It considers threads the person commented on, favoring repeated contacts, PRs, mergers and threads with multiple replies. When there is no suitable thread and at least two slots remain, it can search older issues and PRs authored by the first non-featured endpoint. It checks one page of up to 100 replies or confirms the merger of a public PR. An issue author and each distinct commenter get a link. A reply from another commenter can therefore provide a two-hop path through the author. A search result, comment count or merge flag alone never supplies the new link. When the combined page has fewer than 100 items, it replaces the separate author lookup. If the chosen thread fails to connect, GitHop can use that saved request to confirm a merger or check one respondent’s other discussions. A full page or a legacy comment-only cache uses the original separate author lookup instead. The browser caches normalized thread information without message bodies.

## Combining evidence

GitHop pools work evidence by unordered account pair. It processes stronger evidence types first, in the order below. For example, a file edit and a review of the same PR contribute one work item. It strips URL fragments and query strings and normalizes issue and PR references with the same repository and number.

When an item cites two URLs, either matching a previously seen artifact suppresses the item. Both references are marked seen. Without URLs, the fallback key combines the type and description. This is a heuristic. A commit and a PR can still describe the same change under different URLs.

The first retained item supplies the edge type. The number of retained items is `n`. Up to three further examples travel with the edge. Follows and organizations stay separate from work evidence.

## Ranking equal distances

Every edge adds exactly one hop. Within a hop count, a lower cost wins. These point values express design preferences. They have no units or statistical interpretation.

```text
Work type                  Penalty
Coauthored commit                0
Same line                       40
Same file                      120
Review or merge                150
Issue fix                      180
PR discussion                  250
Tag and response               280
Issue discussion               350
```

`work cost = 820 + round((180 + penalty) / √n)`

A follow costs 2,150 points and an organization costs 2,450. Repetition makes a work connection cheaper with diminishing returns. Cost never buys another hop.

## Breadth-first search

The search starts with the source at distance zero. Each round processes one complete distance layer. For each newly reached account it keeps the best parent, the incoming edge and cumulative score, plus up to three other equal-depth parents for comparison. A cheaper candidate at the same depth can replace the parent before the account is expanded. Exact score ties prefer the alphabetically earlier lowercase parent handle.

```text
frontier = [source]
while frontier has accounts
    create an empty next layer
    for each account in frontier
        relax its outgoing edges
        nominate it for each unexpanded organization
    for each nominated organization
        take up to four cheapest parents in this layer
        relax one hop to each member
        mark the organization expanded
    frontier = next layer
```

To relax an edge, discard a longer candidate. On first discovery, enqueue the account once for the next layer. A better equal-length candidate updates its record in place. Following the winning parent pointers backward reconstructs the path.

Every shortest path of length d + 1 ends with an edge from depth d. Once all parents at depth d have been considered, a later layer cannot improve the hop count. Using the cheapest prefix for each parent also minimizes additive cost at the shortest distance. This guarantee applies to the graph loaded for that search.

An organization with k members could generate k × (k − 1) directed links. GitHop stores a membership list instead. Every exit costs the same, so the cheapest member in the earliest reachable layer gives the best possible entry. The winning prefix needs just one entry. For alternatives, at most four parents expand the list in that same layer. Expanding immediately from the first member encountered would risk missing a cheaper parent in that layer.

## The last hop and alternatives

A final pass considers repeated collaborators of the destination. It keeps the baseline path and can try other last hops supported by at least two distinct work items. It skips this step for a self-search or direct work link. It rejects prefixes that already pass through the destination and routes more than two hops longer than the baseline.

GitHop ranks the primary route by hop count first, then by total evidence cost minus the final collaboration bonus. Only exact score ties use the sum of log₂(1 + outgoing degree) over the intermediaries, favoring less connected intermediaries. Degree counts explicit outgoing links in the enabled graph and excludes implicit organization links. It does not depend on leaderboard reports. Lowercase usernames settle remaining ties.

```text
repeat = min(1500, round(900 × log2(n)))
code   = 650 if at least 3 qualifying items, else 0
rank   = total edge cost − repeat − code
```

These bonuses apply to repeated work. Reviews or merges, coauthorship, issue fixes and same-line edits qualify for the code bonus.

Compare Paths shows up to four different chains. The search examines up to eight ranked finishes. For each it also tries changing one preceding branch within 16 steps of the destination. That can reveal routes that split and rejoin before the last hop. Chains containing repeated accounts are discarded. Multiple kinds of evidence for the same people count as one route. Alternatives must score within 1,900 points of the winner or better. A recurring winner requires recurring finishes in the alternatives. After the winner, the search prefers fewer hops, then less overlap with already displayed intermediaries, then stronger evidence. It does not enumerate every possible path.

A selected alternate is identified by its intermediate handles in the URL fragment. The browser selects it only if it matches a newly computed candidate. Old links with a single final intermediary still work.

## Performance and limits

For V reached accounts, E explicit outgoing edges scanned and M membership entries examined, the breadth-first traversal takes `O(V + E + M)` expected time with hash maps. The search records and layer queues use linear space. This excludes network time, building the graph and selecting final candidates.

Building the graph can still require quadratic work for a file with many editors. Evidence is sorted per pair. For C final candidates and maximum prefix length D, cycle checks and sorting can take `O(C × D + C log C)` per destination. Discovery can rebuild the graph after each expansion.

A completed legend search can reuse reachable legend routes in the same tab for 15 minutes. For one minute after an empty legend search, the browser rechecks local evidence, including file matches from other tabs, before reusing the miss. If the shared feed failed or is five minutes old, a fresh unsuccessful search can check it again and rerun the graph with the same evidence. Failed retries have a one-minute cooldown. Partial results do not populate that route cache. Normalized public evidence can remain in the browser for six hours. A missing account is cached for five minutes. API limits, stale snapshots and different browser caches can change the result.

Community rankings are separate. When enabled, the browser can report intermediate usernames individually after eligible searches. Leaderboard totals never influence the route score.

## Reproducing a result

Use Node 24 or newer. With the same snapshot and source revision, run the following commands from the repository root.

```sh
node --test *.test.mjs
node build.mjs
pnpm dlx wrangler@4.175.0 d1 migrations apply DB --local
pnpm dlx wrangler@4.175.0 dev --local
```

The graph implementation lives in `public/graph.js`. Weights live in `public/rank.js`. The API sampling and fallback rules live in `public/discovery.js` and `public/routes.js`. For an exact replay of a live search, you also need the same normalized evidence and enabled modes. A shared URL records the endpoints and optional last intermediary, so it can resolve differently later.

The tests compare shortest paths with explicitly expanded organization links on randomized graphs. They also exercise follow direction, duplicate evidence, cycles, cache boundaries and fallback budgets.
