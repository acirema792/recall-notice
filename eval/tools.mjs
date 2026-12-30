// Checks the Meko key and saves the tool list. Stores nothing and searches nothing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Meko } from '../src/context/meko.mjs';
const m = await new Meko({ key: process.env.MEKO_API_KEY, datapack: process.env.MEKO_DATAPACK_ID }).connect();
const { tools } = await m.rpc('tools/list', {});
mkdirSync('eval/results', { recursive: true });
writeFileSync('eval/results/meko-tools.json', JSON.stringify(tools, null, 1));
console.log('Key accepted.', tools.length, 'tools. Our own counters:', m.calls);
