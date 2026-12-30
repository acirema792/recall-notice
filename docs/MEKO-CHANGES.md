# What Meko does here, and what is still local

| Part | On the local stand-in | On Meko | File |
|---|---|---|---|
| Shared memory | in-memory, word overlap | `memory_add`, `memory_update`, `context_search` | `src/context/meko.mjs` |
| Documents | in-memory | `knowledgebase_upload_document` | same |
| Decision trace | in-memory list | `conversation_create`, `conversation_add_message` with `reasoning` and `plan`; read in the portal's Observe view | same |
| Tokens | counted by us | also `track_token_usage` | same |
| Recall report | in-memory | `artifact_put` | same |
| Links between facts and decisions | SQLite | still SQLite in both runs. The datapack's Postgres once it can be created: same SQL (`npm i pg`), not tried | `src/ledger.mjs` |
| Lessons the team shares | counted only | `memory_promote`, only after a person agrees | not wired to a screen yet, never used: in run 14 nothing was promoted, and the portal lists all 44 memories as private (41 are ours) |
| Self-learning loop | list of weak searches | missing flatbread label: `selflearning_shortfalls`, add the label, `selflearning_verify` | only the log read is written |

## Work log and next steps
0. **Blocked: the Postgres database.** The docs say Meko Cloud has the tools to create one ([docs](https://docs.mekodata.ai/use-meko/amp/)), but our key lists 49 tools and none of them do it (`eval/results/meko-tools.json`, Dec 24). `datapack_create` says SQL access "is not part of the published MCP surface". So both Meko runs kept the links in local SQLite. If the tools appear, a person decides before anything is created.
1. **Done 2026-12-29:** `npm run probe`, 5 calls, one invented fact stored (`eval/results/meko-shapes.json`).
   - Worked: `conversation_create`, `memory_add`, `context_search`. The fact came back word for word in the search right after it was stored (one fact, one search).
   - Refused: `selflearning_status` and `datapack_describe` ("conversation_id_required", though the tool list calls it optional). Id added, not tried again.
   - Found before the test: our script left out two required ids, and our client sent an agent name to tools that refuse it (this would have broken token records in the full run).
   - Found from the replies: search results sit under `results`, so our search code would have stopped on the first real reply. Fixed.
   - `test/meko.test.mjs` now checks every call we make against Meko's own tool list, offline.
   - The datapack is no longer empty: it holds the test fact `[probe:one v1]`. The kitchen ignores it, because its tag isn't one of ours.
   - We don't use Meko's `token_savings` numbers: for one stored fact it reported 9,800 of 10,000 tokens saved, which doesn't measure our work.
2. **Done 2026-12-29:** `npm run probe2`, 10 calls, all answered (`eval/results/meko-shapes-2.json`).
   - A corrected fact came back with the new text in a search right after the correction, and the old text was gone. Two nearly identical facts stayed apart. One try each.
   - Saving a file and reading the search log worked. Saving a decision and a token record were accepted; neither was read back.
   - The text of an uploaded document was in Meko's search reply 40 seconds later. Our client could not read that field yet, so the results file says `documentFound: false`. Fixed since.
   - The search log works with the conversation id that the first test lacked. `selflearning_status` and `datapack_describe` were not tried again; the run doesn't use them.
   - The saved decision was NOT returned by a search 40 seconds later. By default Meko only returns near matches, and our search used other words. The comparison search now asks for every past decision (`conversation_hit_distance: 2`), which is fairer to the "simple search" we compare with. Not tried on Meko yet, so the form of such a hit is still a guess.
   - The datapack also holds a second test fact, one document, one file and one saved decision, all invented. The kitchen and the comparison skip them.
3. **Separate check first (check 7, 2026-12-29): REJECT for the full run, 9 findings. Eight fixed; the ninth, a weak comparison, is now stated next to the number and measured a second way.** It would have replayed AI replies from December 24; one failed request out of 154 would have thrown the run away; misread messages and unsafe trays could not be reported on Meko; a search reply we can't read would have counted as 0 for the "simple search". These fixes have no separate check.
   **Check before the run, 2026-12-29 15:08 UTC, 2 calls: the run was put on hold.** The saved decision was read back complete (`conversation_get`: input, output, reasoning, plan). The search for all past decisions failed once with `langfuse_unavailable`, an error on Meko's side. Not known: whether it passes by itself or always comes with `conversation_hit_distance: 2`. The three earlier searches did not use that option and worked.
   Changed since: this error is tried again although it comes inside a normal reply; the kitchen's own searches no longer use the option; if the comparison search still fails, the run stands and the comparison is reported as "not measured".
   **Done 2026-12-29: check repeated (2 calls), then the full run.** The error had passed by itself. A decision is not found from inside its own conversation, but it is from another one. Results: README.md and docs/EVAL.md. The links are in `eval/cache/meko-links.sqlite`. The datapack is used: another full run needs a new, empty one.
   **Search question changed after a test (15 searches, 2026-12-29):** the dish's name, up to 100 results. Old question 3 of 6, name 6 of 6. Details: docs/EVAL.md. First used in run 14.
   **Done: run 14 (2026-12-30, 00:20 to 00:55 UTC):** valid, dish's own fact missed in 0 of 12 questions, recounted (check 10). New datapack `recall-notice-run-2`, `npm run eval:meko`, links in `eval/cache/meko-links-14.sqlite`. It is used now: another full run needs a new, empty one. A run first searches once and refuses a datapack that isn't empty. A refusal still uses six AI requests and the run number: then use `--from 15`.
   Used so far, after run 14: about 80 of 500 searches.
   `npm run rehearse` runs the whole thing against an imitation server on this computer. Counted there: 161 requests (6 of them read the saved decisions back), 30 searches, 12 turns, 41 facts, 33 documents, out of 500 searches, 500 turns and 5,000 facts. The client stops itself at 150 searches or turns. A request that fails in passing is tried again, at most 4 times; every retry is saved with the results.
4. **Not done:** the self-learning loop on the missing label.
5. The larger test (36 messages, four runs) ran on the stand-in only, and is labelled so everywhere.

## Risks
- What Meko decides in the run: which facts reach the serving AI (its own answers, facts not found, facts out of date) and what a simple search finds. The 97-of-97 kind of number comes from the links and the rule on our side. The checker lost half of the facts on purpose and it stayed 22 of 22. Say this next to the results.
- Still a guess: the form of a past decision found by search, and `memory_promote`.
- Search on Meko ranks by meaning, so it may miss a fact our stand-in finds. A missed fact is shown to the agent as "not found", and the code rule still decides from the ledger.
- Meko extracts its own memories from saved turns. Those could look like facts. We only use a memory whose whole text matches what the ledger says now; anything else is dropped and counted. If Meko rewords what we save, every fact would be dropped. Two test facts and one correction came back word for word (2026-12-29); that is a small sample.
