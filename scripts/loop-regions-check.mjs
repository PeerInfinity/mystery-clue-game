// Regions (docs/authored-stories.md, finding 204) on the case written for them, through the real page: the loop's
// box says where one is and what the way to a visit takes; a visit in another region spends the way first, one in
// the same region nothing; a visit the way would bring one to too late is not possible; a new loop begins at the
// start again. Seconds.
//   CASE=cases/miniatures/last-tide node scripts/loop-regions-check.mjs
import { CASE, STORE, pageUrl, CDP } from './case-env.mjs';

if (!/last-tide$/.test(CASE)) { console.log(`loop-regions-check: written for cases/miniatures/last-tide, not ${CASE}: nothing to do`); process.exit(0); }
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
const here = () => ev(`document.querySelector('.visits [data-here]')?.innerText ?? ''`);
const left = () => ev(`document.querySelector('.visits .visits-head')?.innerText ?? ''`);
const row = async (id) => (await rows()).find((r) => r.id === id) ?? {};

await send('Page.navigate', { url: pageUrl(BASE) }); await sleep(1200);
await ev(`localStorage.removeItem(${J(STORE)}); 1`);
await send('Page.reload'); await sleep(1000);
// Ready once the page's own script has drawn it (as in path-check.mjs): the buttons are there before that, and a press then does nothing.
for (let i = 0; !(await ev(`typeof window.__routes === 'function'`).catch(() => false)); i++) { if (i === 300) throw new Error('page not ready'); await sleep(100); }
for (let i = 0; i < 8 && !(await ev(`!!document.querySelector('[data-visit]')`)); i++) { await click('#next'); await sleep(150); }

// A loop begins on the quay: a visit there names no way, one in the upper town and one over the water do.
check(/You are at the quay/.test(await here()), `the box says where one is: ${J(await here())}`);
check(/12 half hours left/.test(await left()), `a whole loop is left: ${J(await left())}`);
let k = await row('keybook'), nadia = await row('ask_secretary'), yard = await row('yard_no');
check(!k.off && !/to get to/.test(k.note), `a visit on the quay names no way: ${J(k)}`);
check(!nadia.off && /1 half hour to get to the upper town/.test(nadia.note), `the upper town is half an hour away: ${J(nadia)}`);
check(!yard.off && /2 half hours to get to the boatyard/.test(yard.note), `the boatyard is an hour away: ${J(yard)}`);
// The key book: half an hour, and no way spent. Then the chandlery: the way, then the visit.
await click('[data-visit="keybook"]'); await sleep(300);
check(/11 half hours left/.test(await left()) && /the quay/.test(await here()), `a visit in the same region spends only itself: ${J(await left())}`);
// A visit in another region is offered with the way to it: nothing is spent until it is accepted.
const offerText = () => ev(`document.querySelector('#story [data-offer]')?.innerText ?? ''`);
check(/Go to the upper town/.test(await here()) && /Go to the boatyard/.test(await here()), `the box offers each way out of where one is: ${J(await here())}`);
await click('[data-visit="ask_secretary"]'); await sleep(300);
check(/That is in the upper town, 1 half hour away\./.test(await offerText()), `the way is offered: ${J(await offerText())}`);
check(/11 half hours left/.test(await left()) && /You are at the quay/.test(await here()), `and nothing is spent by asking: ${J(await left())}`);
await click('[data-offer-no]'); await sleep(200);
check(!(await offerText()), 'refused, the offer is gone');
await click('[data-visit="ask_secretary"]'); await sleep(200);
await click('[data-go-visit="ask_secretary"]'); await sleep(300);
check(/9 half hours left/.test(await left()), `accepted, the way is spent first and then the visit: ${J(await left())}`);
check(J((await ev('window.__loops.record()')).at(-1).actions) === J([{ visit: 'keybook', at: 0 }, { move: 'town', at: 1 }, { visit: 'ask_secretary', at: 2 }]), `the record has the move as an act of its own: ${J((await ev('window.__loops.record()')).at(-1).actions)}`);
check(/You are at the upper town/.test(await here()), `and one is there now: ${J(await here())}`);
// From the upper town the boatyard is an hour and a half, and the quay half an hour.
const y2 = (await rows()).find((r) => /Joe Trask/.test(r.label)) ?? {}, w2 = (await rows()).find((r) => /net loft/.test(r.label)) ?? {};
check(/3 half hours to get to the boatyard/.test(y2.note), `from the upper town the boatyard is an hour and a half: ${J(y2)}`);
check(/1 half hour to get to the quay/.test(w2.note), `and the quay half an hour: ${J(w2)}`);
// Over the water and waiting for five: then there is no time to be anywhere else, and no way back up the hill.
await click(`[data-visit="${y2.id}"]`); await sleep(200);
await click(`[data-go-visit="${y2.id}"]`); await sleep(300);
check(/You are at the boatyard/.test(await here()), `one is at the boatyard: ${J(await here())}`);
check(/1 half hour left/.test(await left()), `the way and the wait are spent: ${J(await left())}`);
check((await rows()).every((r) => r.off), `nothing more can be reached this loop: ${J((await rows()).filter((r) => !r.off))}`);
// A new loop begins on the quay again.
await click('[data-day-end]'); await sleep(300);
check(/You are at the quay/.test(await here()) && /12 half hours left/.test(await left()), `a new loop begins at the start: ${J(await here())}`);
// A move alone: to the upper town and back, with no visit. Each takes its time; the record keeps both.
await click('[data-move="town"]'); await sleep(300);
check(/You are at the upper town/.test(await here()) && /11 half hours left/.test(await left()), `a move alone takes its time: ${J(await here())} ${J(await left())}`);
check(!/Go to the upper town/.test(await here()) && /Go to the quay/.test(await here()), `no way is offered to where one is: ${J(await here())}`);
await click('[data-move="quay"]'); await sleep(300);
check(/You are at the quay/.test(await here()) && /10 half hours left/.test(await left()), `and so does the way back: ${J(await left())}`);
k = await row('keybook');
check(!k.off && !/to get to/.test(k.note), `back on the quay the key book names no way: ${J(k)}`);
await click('[data-visit="keybook"]'); await sleep(300);
check(J((await ev('window.__loops.record()')).at(-1).actions) === J([{ move: 'town', at: 0 }, { move: 'quay', at: 1 }, { visit: 'keybook', at: 2 }]), `the record: there, back, and then the visit an hour later: ${J((await ev('window.__loops.record()')).at(-1).actions)}`);
if (errors.length) { failures++; console.log(`FAIL page errors: ${errors.join(' | ')}`); }
await ev(`localStorage.removeItem(${J(STORE)}); 1`);
ws.close();
console.log(failures ? `${failures} failure(s)` : 'regions: the box says where one is and offers each way out, a visit elsewhere is offered with its way, a move is an act of its own in the record, and a new loop begins at the start');
process.exit(failures ? 1 : 0);
