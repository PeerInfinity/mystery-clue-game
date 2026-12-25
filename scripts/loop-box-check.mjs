// The loop's box where it tells only what was learnt (`delivery.box: "learnt"`; docs/authored-stories.md, finding
// 199), on the case written for it, through the real page: visits that share a label are one line; a window's hours
// are not said until the entry they follow from has been read, and the visit is "not now" outside it; once read, the
// hours are said and the visit waits; a new loop offers the first scene again. Seconds.
//   node scripts/serve.js &   google-chrome --headless=new --remote-debugging-port=9333 about:blank &
//   CASE=cases/miniatures/four-oclock-alarm node scripts/loop-box-check.mjs
import { CASE, STORE, pageUrl, CDP } from './case-env.mjs';

if (!/four-oclock-alarm$/.test(CASE)) { console.log(`loop-box-check: written for cases/miniatures/four-oclock-alarm, not ${CASE}: nothing to do`); process.exit(0); }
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
const SAM = 'Talk to Sam Osei at the front desk';
const sam = async () => { const all = (await rows()).filter((r) => r.label === SAM); check(all.length === 1, `one line for "${SAM}", not ${all.length}`); return all[0] ?? {}; };
const readAll = async (story) => { for (let i = 0; i < 6; i++) { if (!(await ev(`!!document.querySelector('.story-tab[data-story="${story}"].on')`))) await click(`.story-tab[data-story="${story}"]`); if (!(await click('#next'))) break; await sleep(120); } };

await send('Page.navigate', { url: pageUrl(BASE) }); await sleep(1200);
await ev(`localStorage.removeItem(${J(STORE)}); 1`);
await send('Page.reload'); await sleep(1000);
// Ready once the page's own script has drawn it (as in path-check.mjs): the buttons are there before that, and a press then does nothing.
for (let i = 0; !(await ev(`typeof window.__routes === 'function'`).catch(() => false)); i++) { if (i === 300) throw new Error('page not ready'); await sleep(100); }
for (let i = 0; i < 8 && !(await ev(`!!document.querySelector('[data-visit]')`)); i++) { await click('#next'); await sleep(150); }

// The loop's first half hour: the alarm's hour is the story's, so the gallery says its wait; the desk says nothing.
let all = await rows();
check(all.some((r) => r.id === 'gallery' && !r.off && /wait/.test(r.note)), `the gallery waits for four, and says so: ${J(all.find((r) => r.id === 'gallery'))}`);
check(!all.some((r) => ['stairs', 'convince', 'report', 'shop', 'shop_late', 'sack', 'sack_no'].includes(r.id)), `no visit is offered before its reason: ${all.map((r) => r.id)}`);
let s = await sam();
check(s.id === 'desk_early' && !s.off && !/three|wait/.test(s.note), `the desk before three, its hours not said: ${J(s)}`);

// The desk visited and its paper not read: what comes next at the desk is not open yet, and no hour is said.
await click('[data-visit="desk_early"]'); await sleep(300);
s = await sam();
check(s.off && /not now/.test(s.note) && !/three/.test(s.note), `after the empty desk, unread: "not now", no hour: ${J(s)}`);
// The rota read: the hour is said, and the visit waits for it.
await readAll('desk_early'); await sleep(200);
s = await sam();
check(s.id === 'sam_waiting' && !s.off && /three/.test(s.note) && /wait/.test(s.note), `the rota read: three o'clock said, and a wait: ${J(s)}`);
await click('[data-visit="sam_waiting"]'); await sleep(300);
// After three the line is the next scene; its own hours follow from an entry not read, and it is open now.
s = await sam();
check(s.id === 'sam' && !s.off && /not made yet/.test(s.note), `at half past three the line is Sam after his call, new: ${J(s)}`);
// A new loop: the first scene again, made before.
await click('[data-day-end]'); await sleep(300);
s = await sam();
check(s.id === 'desk_early' && !s.off && /done before/.test(s.note), `the next loop begins at the empty desk again, done before: ${J(s)}`);
check((await ev(`document.querySelector('.visits')?.dataset.day`)) === '2', 'the second loop has begun');
if (errors.length) { failures++; console.log(`FAIL page errors: ${errors.join(' | ')}`); }
await ev(`localStorage.removeItem(${J(STORE)}); 1`);
ws.close();
console.log(failures ? `${failures} failure(s)` : 'the box tells only what was learnt: one line a label, hours said once read, "not now" before');
process.exit(failures ? 1 : 0);
