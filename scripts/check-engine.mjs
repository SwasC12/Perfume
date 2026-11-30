// The promotion engine here is a generated copy of kf-publicsite/shared/promotions/engine.ts.
// This fails if it was edited by hand (its body no longer matches its stamped hash).
// To change the engine: edit it in kf-publicsite, then run `npm run sync-engine` there.
import fs from 'node:fs';
import crypto from 'node:crypto';

const file = new URL('../src/app/promotions/engine.ts', import.meta.url);
const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const lines = text.split('\n');
const stamp = /^\/\/ engine-hash: ([0-9a-f]{16})$/.exec(lines[1] || '');
const body = lines.slice(2).join('\n');
const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);
if (!stamp || stamp[1] !== hash) {
  console.error('src/app/promotions/engine.ts was edited by hand. Edit kf-publicsite/shared/promotions/engine.ts and run `npm run sync-engine` there.');
  process.exit(1);
}
console.log('Promotion engine copy OK (' + hash + ').');
