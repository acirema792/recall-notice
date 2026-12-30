// The links between facts and decisions, for a run on Meko. With a database address they go there. Without one
// they stay in a file on this computer: our Meko key has no tool that creates a database.
import { sqliteLedger, postgresLedger } from '../src/ledger.mjs';
export async function linksFor(url, path) {
  const ledger = url ? await postgresLedger(url) : await sqliteLedger(path);
  // Even a run that broke off has left facts on Meko, and a second run would mix with them.
  for (const kind of ['product', 'recipe', 'child', 'tray']) if ((await ledger.list(kind)).length) throw new Error(`A run was already started with these links (${url ? 'database' : path}). Use a new, empty datapack and a new links file.`);
  return { ledger, where: url ? 'Postgres' : 'SQLite file on this computer (NOT Meko)' };
}
// The links file only knows about runs on this computer. So ask Meko too, before anything is stored: an earlier run's
// facts would pass for this run's, and hide the very misses we want to count.
export async function mustBeEmpty(ctx) {
  const hits = await ctx.recall('ingredients: contains, may contain, must avoid', 25);
  if (hits.length) throw new Error(`This datapack is not empty: a search brought back ${hits.length} things. Nothing was stored. Use a new, empty datapack.`);
}
