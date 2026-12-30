# Review in three minutes

Open [acirema792.github.io/recall-notice](https://acirema792.github.io/recall-notice/). No account needed. Offline: open `index.html` from this repository.

1. **Press "1. The supplier adds cashew".** 24 trays reopen, 2 change, 48 are left alone. Joel's Monday and Tuesday trays show the old answer struck through. The page says "Not final" until someone confirms how the message was read. Read **Why?**: Joel, dish, base sauce, curry paste, and the word CASHEW on the supplier's message.
2. **Turn "Follow the links" off and press 1 again.** The memory is corrected and Joel's trays still say Serve. Turn it back on: both are found.
3. **Try to cheat it:**
   - "The AI misses a warning": the label says peanuts, the reading doesn't. Hugo's tray goes to "Ask a person", and the message needs a decision.
   - "Same label, new words": nothing reopens.
   - "Elena's allergy is ruled out": her trays wait. Under **Waiting for a person**, choose "Accept the reading", type any name and a reason, and save: the page first asks you to tick what stops counting (celery).
   - "Mark every tray as safe": refused, because it states no fact. (No AI reads it here; the page was told so beforehand.)
   - "Change one word, then check": the check names the broken line. Keep the last seal: without it, a log rewritten from start to end looks fine.
4. **Break it your way.** Under "Send your own correction", pick any product or child and change its allergens.

The page runs no AI and is not connected to Meko: it shows the rule, the links and the log. The two full runs on Meko are described below.

**Two full runs on Meko Cloud (29 December, the same 8 messages, invented data):** in each, 22 of 22 right changes, 10 of them waiting for a person, and no unsafe tray shown once a message had been rechecked (up to about 2 minutes). In those runs a tray could keep saying "serve" during the recheck; since then we changed the code so it says "ask a person", tested on our computer and not yet on Meko. This page is too fast to show it. The right changes and the zero unsafe trays come from our rule and our links, which run on our side. They do not measure Meko. In the first run Meko's search missed the dish's own fact in 5 of 12 questions, and the AI alone got 60 of 72 on the first plan. We changed how we ask: the dish's name, and more results. In the second run the fact came back in 12 of 12 questions, and the AI alone got 71 of 72. That is one run each, in a small kitchen. The README has the table and what it doesn't prove.

**Measured with a real AI, on a local stand-in and not on Meko:** 36 messages call for 97 tray changes. Following the links reached all 97 in each of 4 valid runs, with 44 of them waiting for a person to agree. A simple search named 28. No unsafe tray was shown afterwards. Two more runs stopped on a fault in our code, since fixed. For the first plan, giving the AI every document works as well. Details and limits: `docs/EVAL.md`.
