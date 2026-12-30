// Puts the page, its style, the workflow code and the invented data into one index.html.
// `node build.mjs` writes it. `node build.mjs --check` fails if it is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
const here = f => new URL(f, import.meta.url), text = f => readFileSync(here(f), 'utf8');
const order = ['scan', 'rules', 'ledger', 'receipt', 'agents', 'context/standin', 'kitchen'];
const name = p => 'm_' + p.replace(/\W/g, '_');
const linked = src => src.replace(/^import \{(.+?)\} from '(?:\.\.?\/)+(?:src\/)?(.+?)\.mjs';$/gm, (_, what, from) => `const {${what}} = ${name(from)};`);
const part = p => {
  const src = text(`src/${p}.mjs`), out = [...src.matchAll(/^export (?:async )?(?:class|function|const) (\w+)/gm)].map(m => m[1]);
  return `const ${name(p)} = (() => {\n${linked(src).replace(/^export /gm, '')}\nreturn { ${out.join(', ')} };\n})();`;
};
const data = Object.fromEntries(['docs.json', 'expected.json'].map(f => [f, JSON.parse(text(`world/${f}`))]));
const js = [`const RN_DATA = ${JSON.stringify(data)};`, ...order.map(part), linked(text('web/app.mjs'))].join('\n').replaceAll('</script', '<\\/script');
const page = text('web/page.html')
  .replace('<link rel="stylesheet" href="web/style.css">', () => `<style>\n${text('web/style.css')}</style>`)
  .replace('<script type="module" src="web/app.mjs"></script>', () => `<script type="module">\n${js}\n</script>`)
  .replace('<!doctype html>', '<!doctype html>\n<!-- Built by build.mjs from web/ and src/. Edit those, not this file. -->');
if (/^import /m.test(js) || page.includes('src="web/')) throw new Error('something was not put inside the page');
if (process.argv.includes('--check')) { if (page !== text('index.html')) { console.error('index.html is out of date: run npm run build'); process.exit(1); } }
else { writeFileSync(here('index.html'), page); console.log(`index.html, ${Math.round(page.length / 1024)} KB`); }
