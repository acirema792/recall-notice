# Concept: Recall Notice

**When an agent's memory turns out to be wrong, find every decision it touched, and fix only those.**

## The obvious way to build this, and ours
| The obvious way | Ours |
|---|---|
| Agents save memories and find them again | What happens when a saved memory was **wrong** |
| A log or trace viewer for loan or purchase approvals | Each decision links down to the version of every label it used, so the trail also works **forwards** |
| "Explain this decision" written by a model | The chain is read from stored links, down to the words on the label |
| Update the memory and carry on | Old decisions are reopened; making one less strict waits for a person |
| Out-of-date decisions found by asking the AI again | The list of out-of-date decisions is one recursive SQL query. It runs in SQLite on our computer: our Meko key cannot create a database |

## The scenario
A school kitchen: 6 dishes, 12 children (11 with allergies), 72 tray decisions. A supplier changes a curry paste. The paste is in a base sauce, and the base is in two dishes whose names never mention curry. Searching for "curry paste" doesn't lead to the trays. The links do.

A real case this echoes: a caterer wrote that a supplier's switch to a curry paste with nuts went unnoticed until a pupil had an anaphylactic reaction; she recovered ([Sue Parfett, Independent Education Today, 2014](https://ie-today.co.uk/catering-and-hospitality/insight_from_the_experts_2)). One person's account, not a statistic.

## What we don't claim
- We did not invent the method. Research already covers it: [PACMI](https://arxiv.org/abs/2610.05732) and [When Facts Change, Which Decisions Break?](https://arxiv.org/abs/2611.19859). Our part is a usable product on Meko, with a person in charge.
- Not a medical or food-safety system. All data is invented.

## What we count
36 messages, each sent to a fresh plan, should cause 97 tray changes. We count how many each method finds: with our links, by a simple search of past decisions, and by only updating the memory (0 by definition).
