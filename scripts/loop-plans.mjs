// What a case's loops allow, from its export `visits.json` (engine/loop.js): the fewest loops to the goal's answer,
// with one loop's visits for each, and the last loop measured as a puzzle (for each closing visit: the smallest sets
// of visits that reach it in one loop, and how many of each set's orders work). A measure; it fails only when no
// number of loops reaches the goal. Spoilers.
//   node scripts/loop-plans.mjs [<dir>...]     (default: every case that has a visits.json)
import fs from 'node:fs';
import path from 'node:path';
import { closingVisits, fewestLoops, lastLoop } from '../engine/loop.js';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const dirs = args.length ? args : fs.readdirSync(path.join(ROOT, 'cases/miniatures')).map((d) => path.join(ROOT, 'cases/miniatures', d)).filter((d) => fs.existsSync(path.join(d, 'visits.json')));
let failed = false;
for (const dir of dirs) {
    const exp = JSON.parse(fs.readFileSync(path.join(dir, 'visits.json'), 'utf8'));
    const hour = (u) => (exp.clock?.[u]?.label.replace(/^.*?, /, '') ?? `${u}`);
    const line = (made) => made.map((m) => `${m.visit ?? `→ ${m.move}`} (${hour(m.at)})`).join(', ') || 'nothing';
    console.log(`${exp.story}: ${exp.visits.length} visits, a ${exp.span ?? 'day'} of ${exp.day} ${exp.unit}s`);
    const few = fewestLoops(exp);
    if (!few) { console.log('  NO number of loops reaches the goal\'s answer'); failed = true; continue; }
    console.log(`  fewest loops to the goal's answer: ${few.loops.length}`);
    few.loops.forEach((made, i) => console.log(`    ${i + 1}: ${line(made)}`));
    const closing = closingVisits(exp);
    if (!closing.length) console.log('  no closing visit: the goal\'s papers may come from different loops');
    for (const target of closing) {
        const { sets } = lastLoop(exp, target);
        console.log(`  the last loop, to "${target}": ${sets.length} smallest set${sets.length === 1 ? '' : 's'} of visits`);
        for (const s of sets) {
            console.log(`    ${s.visits.length} visits, ${s.orders.length} of ${s.of} orders work, done by ${hour(s.ends)} at the earliest`);
            for (const o of s.orders) console.log(`      ${line(o)}`);
        }
    }
}
process.exit(failed ? 1 : 0);
