// Effects (docs/authored-stories.md, finding 201) on the case written for them, through the real page: what a visit
// causes is said in the loop's box and is gone with the loop; a visit that needs something caused is the scene of
// its label only then, and one that was shut gives way to it, with no reason given away. Seconds.
//   CASE=cases/miniatures/count-at-ten node scripts/loop-effects-check.mjs
import { CASE, STORE, pageUrl, CDP } from './case-env.mjs';

if (!/count-at-ten$/.test(CASE)) { console.log(`loop-effects-check: written for cases/miniatures/count-at-ten, not ${CASE}: nothing to do`); process.exit(0); }
const BASE = process.env.URL ?? 'http://localhost:8321/';
const J = JSON.stringify;
const list = await (await fetch(`${CDP}/json`)).json();
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let n = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((r) => { const id = ++n; pending.set(id, r); ws.send(J({ id, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval failed'); return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok, what) => { if (!ok) { failures++; console.log(`FAIL ${what}`); } };
const click = (sel) => ev(`(() => { const b = document.querySelector(${J(sel)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
const rows = () => ev(`[...document.querySelectorAll('.visits li')].map((li) => ({ id: li.querySelector('button').dataset.visit, label: li.querySelector('button').innerText, off: li.querySelector('button').disabled, note: li.querySelector('span').innerText }))`);
const WATCH = 'Watch the box office at the interval, from behind the coat rail';
const watch = async () => { const all = (await rows()).filter((r) => r.label === WATCH); check(all.length === 1, `one line for "${WATCH}", not ${all.length}`); return all[0] ?? {}; };
const effects = () => ev(`document.querySelector('.visits [data-effects]')?.innerText ?? ''`);
const readAll = async (story) => { for (let i = 0; i < 6; i++) { if (!(await ev(`!!document.querySelector('.story-tab[data-story="${story}"].on')`))) await click(`.story-tab[data-story="${story}"]`); if (!(await click('#next'))) break; await sleep(120); } };

await send('Page.navigate', { url: pageUrl(BASE) }); await sleep(1200);
await ev(`localStorage.removeItem(${J(STORE)}); 1`);
await send('Page.reload'); await sleep(1000);
// Ready once the page's own script has drawn it (as in path-check.mjs): the buttons are there before that, and a press then does nothing.
for (let i = 0; !(await ev(`typeof window.__routes === 'function'`).catch(() => false)); i++) { if (i === 300) throw new Error('page not ready'); await sleep(100); }
for (let i = 0; i < 8 && !(await ev(`!!document.querySelector('[data-visit]')`)); i++) { await click('#next'); await sleep(150); }

// Nothing caused yet: no line of effects; the interval is the plain scene, and no reason of another is said.
let w = await watch();
check((await effects()) === '', `no effects said at the start: ${J(await effects())}`);
check(w.id === 'watch' && !w.off && /wait/.test(w.note) && !/safe|asked|first,/.test(w.note), `the interval is the plain scene, waiting, with nothing given away: ${J(w)}`);
check(!(await rows()).some((r) => ['found', 'found_locked', 'treasurer_no', 'stage_manager', 'count_again'].includes(r.id)), 'no visit is offered before its reason');
// Marcus Bell asked: the effect is said, and the interval's scene is the other one, with no word of why.
await click('[data-visit="ask_lighting_operator"]'); await sleep(300);
check(/Marcus Bell has been asked about the tin/.test(await effects()), `the effect is said: ${J(await effects())}`);
w = await watch();
check(w.id === 'watch_warned' && !w.off && !/not possible|first,/.test(w.note), `after asking, the interval is the scene for a man warned: ${J(w)}`);
// A new loop: nothing lasts. The count at seven, then again at eight: two effects, and the scene for the tin put away.
await click('[data-day-end]'); await sleep(300);
check((await effects()) === '', 'a new loop begins with nothing caused');
check((await watch()).id === 'watch', 'and the plain scene is back');
await click('[data-visit="count_seven"]'); await sleep(300);
check(/Ruth Adeyemi has counted the tin/.test(await effects()), `the count is said: ${J(await effects())}`);
await readAll('count_seven'); await sleep(200);
check(await click('[data-visit="count_again"]'), 'the second count is offered once the first is read');
await sleep(300);
check(/locked in the office safe/.test(await effects()) && /counted/.test(await effects()), `both effects are said: ${J(await effects())}`);
w = await watch();
check(w.id === 'watch_safe' && !w.off, `with the tin locked away, the interval is the scene of the bare shelf: ${J(w)}`);
if (errors.length) { failures++; console.log(`FAIL page errors: ${errors.join(' | ')}`); }
await ev(`localStorage.removeItem(${J(STORE)}); 1`);
ws.close();
console.log(failures ? `${failures} failure(s)` : 'effects: said in the box, gone with the loop, and the scene of a shared label follows what was caused');
process.exit(failures ? 1 : 0);
