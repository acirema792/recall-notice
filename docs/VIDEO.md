# Video: 2:07, version of 2026-12-30 (limit: under 5:00)

The film is made by scripts in `video/`: the app scenes are the real page (`index.html`) being clicked by a script, the others are text scenes. The voice is a computer voice: Kokoro ("Heart"), an open model under the Apache 2.0 licence. The Mac's own voices are not used: Apple allows them for personal, non-commercial use only. The words below are the captions; the numbers are written out in `video/lines.json` so the voice says them right. `test/claims.test.mjs` fails if a number drifts from the results.

A label at the bottom says what is real. The opening says "Fictional school. Invented messages."; the title, 11:58 and end scenes say only "Fictional school.", and the scene about who keeps what says "How the full Meko runs work." Elsewhere: "Working demo on a stand-in memory, no live AI." for the page (after the Meko scene: "a local stand-in for Meko"), "Real AI, local stand-in for Meko." for the tests, "Real AI, on Meko Cloud." for the Meko picture. Left out of the film, but kept in the README and slides: Meko's search missed 5 of 12 facts in the first full run and 0 of 12 in the second.

| Time | Screen | Words |
|---|---|---|
| 0:00 | Clock: Monday, 10:40. The supplier's message arrives, CASHEW is marked. | 10:40, Monday morning. Lunch is at twelve. A supplier writes: the curry paste now has cashew in it. |
| 0:07 | The page: Joel's tray says Serve. | Joel is allergic to cashew. His lunch was already approved, with the old recipe. |
| 0:12 | "Follow the links" is off. The message is on file, no tray reopened. Joel's tray stays on Serve. | Correct the memory, and the AI agents can know. But nobody goes back to what they already decided. |
| 0:20 | Title | This is Recall Notice. When an agent's memory was wrong, it finds the decisions that relied on it. |
| 0:26 | Links on. The path builds step by step: paste, base, two dishes. | Now we follow the links. The paste is in a base sauce. The base is in two dishes. Neither one says curry. |
| 0:34 | The board: both of Joel's trays change; the rest is darkened, then shown again. | 24 trays are checked again. Two change, both Joel's. 48 are left alone. |
| 0:40 | "Why?" on Joel's tray | Anyone can ask why, down to the word on the label. |
| 0:44 | What Meko keeps. Then two cuts from Meko's portal: Joel's old and new answer. | Meko is the shared memory. It keeps the facts, the documents and the answers. This is Joel's old answer, before the supplier's message. And this is the new one, after it. |
| 0:57 | What Recall Notice adds. | We add the links: which answer relied on which fact. So Meko remembers, and Recall Notice knows what to check again. |
| 1:05 | The fish label from a real test run (message M08, run 12), told again. | An AI can misread. In one test, it noted the milk on a label and left out the fish. The code kept the fish. Felix is allergic to fish, and his tray stayed on "Don't serve". |
| 1:17 | Text: "A new example, from a fresh plan." Then Elena's three trays wait; name, reason and tick; her trays change. | And a less strict answer waits for a person. Elena's father writes: her allergy is ruled out. Three of her trays wait for a name, a reason and a tick. The kitchen lead approves, and now they say "Serve". |
| 1:32 | Results: links 97 of 97 (44 wait for a person), simple search 28 of 97 (43 without a limit). Small: invented kitchen, messages we wrote, stand-in memory, not Meko; eight other runs are in the README. | We tested 36 messages with a real AI, in four full runs. Following the links reached all 97 tray changes. A simple search of past decisions named 28. |
| 1:46 | Clock: 11:58. Joel's new plate next to Elena's and Felix's. | 11:58. Joel's lunch was made again, without the paste. He is safe. He eats at twelve, with Elena and Felix. |
| 1:55 | Title, who it is for, and the link to the page | School lunch is our example. The same idea fits any team whose agents decide from shared memory. Change a fact yourself. No account needed. |

The new plate at 1:46 is story, not a function of the app: the app only says "Don't serve", and the screen says so.

**Make it again:** `python video/voice.py <model folder>` (needs `kokoro-onnx`), then `sh video/render.sh <name>.mp4` with `OUT` set to a work folder that holds `join`, `mux` and `soundcheck`, built with `swiftc` from the files in `video/`. Needs a Mac with Google Chrome. Stills only: `node video/shoot.mjs 12.5 40`.

A good last check: a person who hasn't seen the script watches once, with sound, and says what the product is, what was at stake, what changed, and how it ended for Joel. An AI agent can't hear the voice.
