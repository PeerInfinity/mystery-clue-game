// The careful reader asked for by the host of an Archipelago (`mystery:autoSolve`; ui/world-autoplay.js `live`,
// ui/bridge.js), against the stand-in host (`?bridge=stub`): in the page's own save, with no reload.
//   CASE=<dir> [SEED=<n>] [OFFLINE=1] node scripts/bridge-solve-check.mjs   (OFFLINE: the host has no server; the same must hold)
// A case with visits: asked with no paper held, it must wait and say what each question lacks; the papers are then
// given one at a time, in the reverse of the path's order, and after each it must go on by itself and never fail; it
// makes no visit and ends no day; it ends `done` with the goal solved and checked by the host. A case whose papers
// are earned: asked once, it must reach `done` with every question solved (each solve brings the next papers).
// Then, afresh: a stop from the host and a click of the player's each end it (`stopped`, the strip gone, no reload),
// and it can be asked again.
// Needs the game served and the headless Chrome (scripts/page-checks.mjs starts both).
import fs from 'node:fs';
import path from 'node:path';
process.env.BRIDGE = '1';
const { CASE, CDP, WORLD, STORE, pageUrl } = await import('./case-env.mjs');
const { worldLogic, logicPaperSets } = await import('./export-rules.mjs');

const R = (f) => JSON.parse(fs.readFileSync(path.join(WORLD, f), 'utf8'));
const header = R('case.json'), moves = R('path.json').moves, questions = R('questions.json').questions;
const VISITS = (header.files ?? []).some((f) => f.visit), SEED = Number(process.env.SEED ?? 1);
const J = JSON.stringify, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tabs = await (await fetch(`${CDP}/json`)).json();
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let n = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    // A save left by an earlier run, with questions the stand-in host does not list: the page asks whether this is a new room. It is.
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((r) => { const id = ++n; pending.set(id, r); ws.send(J({ id, method, params })); });
// (An evaluation sent while the page is loading may never be answered: it is given up after a while.)
const ev = async (expr) => { const r = await Promise.race([sleep(20000).then(() => { throw new Error('no answer from the page'); }), send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })]); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval failed'); return r.result?.result?.value; };
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
let failures = 0;
const fail = (why) => { failures++; console.log(`FAIL ${why}`); };
const URL_ = pageUrl(process.env.URL ?? 'http://localhost:8321/', [`seed=${SEED}`, 'iframeId=mystery&bridge=stub', ...(process.env.OFFLINE ? ['stubOffline=1'] : []), 'answers=evidence'].join('&'));
const marker = `window.__sameLoad = true; 1`;
// What goes over the wire, both ways: the ids in each event (a case with export ids: none of them may carry a name).
const wire = [];
const pull = async () => { wire.push(...(await ev(`(() => { const w = window.__wire ?? []; window.__wire = []; return w; })()`).catch(() => []) ?? [])); };
async function fresh() {
    await pull();
    await send('Page.navigate', { url: URL_ }); await sleep(800);
    await ev(`localStorage.removeItem(${J(STORE)}); 1`);
    await send('Page.navigate', { url: URL_ }); await sleep(1200);
    for (let i = 0; i < 150 && !(await ev(`!!window.__stub && !!window.__ap?.onAutoSolve && !!document.getElementById('next')`).catch(() => false)); i++) await sleep(100);
    await sleep(500);
    await ev(marker);
    await ev(`window.__wire = []; window.addEventListener('message', (e) => { const d = e.data?.data?.eventData; if (d) window.__wire.push({ papers: d.papers, solved: d.solved, record: d.record, questionId: d.questionId, question: d.question, waiting: d.waiting }); }); 1`);
    errors.length = 0;
}
const statuses = () => ev('window.__stub.statuses()');
const save = () => ev(`JSON.parse(localStorage.getItem(${J(STORE)}) ?? '{}')`);
/** Wait until the page's last word is one of these (and, for `waiting`, has stood a second). */
async function until(states, ms = 600000) {
    let last = null, since = Date.now();
    for (const t0 = Date.now(); Date.now() - t0 < ms;) {
        const all = await statuses(), s = all.at(-1);
        const key = `${all.length}:${s?.state}`;
        if (key !== last) { last = key; since = Date.now(); }
        if (s && states.includes(s.state) && (s.state !== 'waiting' || Date.now() - since > 1000)) return s;
        if (s?.state === 'failed') return s;
        await sleep(150);
    }
    return { state: 'timeout' };
}

// ---------- to the end ----------
await fresh();
const t0 = Date.now();
await ev('window.__stub.autoSolve({ fast: true }); 1');
if (VISITS) {
    const papers = [...new Set(moves.filter((m) => m.do === 'visit').map((m) => m.file))].reverse();
    let s = await until(['waiting', 'done']);
    if (s.state !== 'waiting') fail(`asked with no paper held, the page says ${s.state}`);
    else if (!s.waiting?.length || !s.waiting.every((w) => w.ways.length && w.ways.every((x) => x.papers.length))) fail(`waiting, and it does not say what each question lacks: ${J(s.waiting)}`);
    let given = 0;
    for (const p of papers) {
        if (s.state !== 'waiting') break;
        await ev(`window.__stub.give(${J(p)}); 1`); given++;
        await sleep(300);
        s = await until(['waiting', 'done']);
        if (s.state === 'waiting' && s.waiting.some((w) => w.ways.some((x) => x.papers.includes(p)))) fail(`${p} was given, and the page still says it lacks it`);
    }
    if (s.state !== 'done') fail(`with every paper given the page says ${s.state}${s.failed ? `: ${s.failed.why}` : ''}`);
    const sv = await save();
    if ((sv.visits?.day ?? 1) !== 1) fail(`the page ended a day (day ${sv.visits.day}): the day is the host's`);
    console.log(`  ${given} of ${papers.length} papers given, in the reverse of the path's order`);
} else {
    const s = await until(['done']);
    if (s.state !== 'done') fail(`the page says ${s.state}${s.failed ? `: ${s.failed.why}` : ''}`);
}
{
    const sv = await save(), solved = Object.keys(sv.solved ?? {}), host = await ev('window.__stub.solved()'), last = (await statuses()).at(-1);
    const goal = questions.find((q) => q.answer != null && Number.isInteger(q.answer_given_at)) ?? questions[0];
    if (!solved.includes(goal.id)) fail(`the goal (${goal.id}) is not solved`);
    for (const q of solved) if (!host.includes(q)) fail(`${q} is solved on the page and the host has no check for it`);
    if (J([...(last?.solved ?? [])].sort()) !== J([...solved].sort())) fail(`the last status lists ${J(last?.solved)} solved, the page has ${J(solved)}`);
    if (!(await ev('window.__sameLoad === true'))) fail('the page was reloaded');
    if (errors.length) fail(`page error: ${errors.splice(0).join(' | ')}`);
    console.log(`  ${(await statuses()).map((x) => x.state).join(' → ').replace(/(running → waiting → )+/g, (m) => `(running → waiting)×${m.length / 20} → `)}; ${solved.length} question(s) solved in ${Math.round((Date.now() - t0) / 1000)} s`);
}

// ---------- one question at a time, at once (the host's bot) ----------
{
    await fresh();
    const ids = questions.map((q) => q.id);
    if (VISITS) for (const p of [...new Set(moves.filter((m) => m.do === 'visit').map((m) => m.file))]) await ev(`window.__stub.give(${J(p)}); 1`);
    await sleep(300);
    const ask = async (q, opts = { instant: true }) => { const before = (await statuses()).length; await ev(`window.__stub.autoSolve(${J({ question: q, ...opts })}); 1`); return before; };
    const answer = async (q, before, states, ms = 120000) => { for (const t = Date.now(); Date.now() - t < ms;) { const s = (await statuses()).slice(before).filter((x) => x.question === q).at(-1); if (s && [...states, 'failed'].includes(s.state)) return s; await sleep(50); } return { state: 'timeout' }; };
    // One that cannot be solved yet (if there is one): it waits, says what that question lacks, and solves nothing.
    const shut = await ev(`${J(ids)}.find((q) => !window.__delivery.open(q)) ?? null`);
    if (shut) {
        // (It lacks a paper: it waits and names the paper. It rests only on questions that can be solved: they are
        // answered on the way and it is done; the page is then begun afresh for what follows.)
        const b = await ask(shut), s = await answer(shut, b, ['waiting', 'done'], 60000);
        if (s.state === 'waiting') {
            if (!s.waiting?.some((w) => w.question === shut) || !s.waiting.some((w) => w.ways.some((x) => x.papers.length))) fail(`${shut} waits, and the page does not say for which paper: ${J(s)}`);
            await ev('window.__stub.autoSolve({ stop: true }); 1'); await answer(shut, b, ['stopped'], 10000);
        } else if (s.state !== 'done') fail(`${shut} cannot be solved yet, and asked for by itself the page says ${J(s)}`);
        console.log(`  ${shut}, not open, asked for by itself: ${s.state}${s.state === 'done' ? ` (with ${s.solved.filter((x) => x !== shut).join(', ')} on the way)` : ''}`);
        await fresh();
        if (VISITS) for (const p of [...new Set(moves.filter((m) => m.do === 'visit').map((m) => m.file))]) await ev(`window.__stub.give(${J(p)}); 1`);
        await sleep(300);
    }
    const times = [];
    for (let left = [...ids]; left.length;) {
        const q = await ev(`${J(left)}.find((q) => window.__delivery.open(q)) ?? null`);
        if (!q) { fail(`no question left is open: ${left.join(', ')}`); break; }
        const was = Object.keys((await save()).solved ?? {}), t = Date.now(), b = await ask(q), s = await answer(q, b, ['done']);
        times.push(Date.now() - t);
        if (s.state !== 'done') { fail(`${q} asked for by itself: the page says ${s.state}${s.failed ? `: ${s.failed.why}` : ''}`); break; }
        const now = Object.keys((await save()).solved ?? {}), more = now.filter((x) => !was.includes(x));
        if (J(more) !== J([q])) fail(`${q} asked for by itself, and solved: ${more.join(', ') || 'nothing'}`);
        if (!(await ev('window.__stub.solved()')).includes(q)) fail(`${q} is done and the host has no check for it`);
        if (await ev(`!!document.querySelector('.autoplay-strip') || document.body.classList.contains('autoplaying')`)) fail(`${q} is done and the strip is still there`);
        left = left.filter((x) => x !== q);
    }
    // Afresh, in another order (the last question first, as a bot that walks a world's own order may: the host's
    // rule for a question names papers only): what the asked question rests on, and a question that holds the
    // reading, the reader answers on the way. Every request
    // must still end `done`; what else it solved is counted, and the host must have a check for each.
    await fresh();
    // (Every paper in hand, so that the order is held back by nothing but what a question rests on.)
    for (const f of header.files ?? []) if (f.reply == null) await ev(`window.__stub.give(${J(f.id)}); 1`);
    await sleep(300);
    // And with the page not drawn at all, as when the host's app has another panel in front of its frame.
    await ev(`document.documentElement.style.display = 'none'; 1`);
    let extra = 0, asked = 0;
    for (let left = [...ids]; left.length;) {
        const done = Object.keys((await save()).solved ?? {});
        left = left.filter((x) => !done.includes(x));
        if (!left.length) break;
        const q = left.at(-1);   // the last, whatever it rests on: the reader answers that on the way
        const b = await ask(q), s = await answer(q, b, ['done']); asked++;
        if (s.state !== 'done') { fail(`the other order: ${q} asked for by itself: the page says ${s.state}${s.failed ? `: ${s.failed.why}` : ''}${s.waiting ? ` ${J(s.waiting)}` : ''}`); break; }
        const now = Object.keys((await save()).solved ?? {}), host = await ev('window.__stub.solved()');
        extra += now.length - done.length - 1;
        for (const x of now) if (!host.includes(x)) fail(`the other order: ${x} is solved and the host has no check for it`);
    }
    await ev(`document.documentElement.style.display = ''; 1`);
    console.log(`  the other order, the page not drawn: ${asked} asked for, ${extra} more solved on the way (what the asked one rests on)`);
    // The host's own rule (the export's: scripts/export-rules.mjs): each question asked for first of all, with only the
    // papers of one set of its rule in hand, and so for every set. It must end `done`: a rule that the page cannot
    // play is a check the host's bot stops at.
    const logic = VISITS ? null : worldLogic(CASE);
    if (logic) {
        let sets = 0;
        for (const [q, list] of logicPaperSets(logic)) for (const set of list) {
            await fresh();
            for (const p of set) await ev(`window.__stub.give(${J(p)}); 1`);
            await sleep(300);
            const b = await ask(q), s = await answer(q, b, ['done', 'waiting'], 120000); sets++;
            if (s.state !== 'done') { fail(`by its rule ${q} needs only ${[...set].join(', ') || 'no paper'}: asked for with those, the page says ${s.state}${s.failed ? `: ${s.failed.why}` : ''}${s.waiting ? ` ${J(s.waiting.filter((w) => w.question === q))}` : ''}`); if (s.state === 'waiting') await ev('window.__stub.autoSolve({ stop: true }); 1'); }
        }
        console.log(`  by the host's rule: ${sets} set(s) of papers, each enough for its question from a fresh page`);
        await fresh();
    }
    // Asked again when solved: done at once.
    { const q = ids[0], b = await ask(q), s = await answer(q, b, ['done'], 5000); if (s.state !== 'done') fail(`${q} asked for again when solved: ${s.state}`); }
    { const b = await ask('q.no-such'), s = await answer('q.no-such', b, ['done'], 5000); if (s.state !== 'failed') fail(`a question the case has not: ${s.state}`); }
    if (!(await ev('window.__sameLoad === true'))) fail('one question at a time: the page was reloaded');
    if (errors.length) fail(`one question at a time: page error: ${errors.splice(0).join(' | ')}`);
    times.sort((a, b) => a - b);
    console.log(`  one question at a time, instant: ${times.length} of ${ids.length} solved, each alone; ${(times.reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s in all, median ${times[times.length >> 1]} ms, longest ${times.at(-1)} ms`);
}

// ---------- at the visible pace, while the host's states keep coming ----------
// (A case with visits: the host's loop number changes while the reader's cursor is on its way to a control. The page
// is drawn again at each, and the press must still land: found by the Action Nodes host on Before the Poll.)
if (VISITS) {
    await fresh();
    // (The export in the case's own ids: the check's host takes and says those, and speaks the export's on the wire.)
    const visits = (await import('./export-visits.mjs')).exportVisits(CASE, { internal: true });
    const q = visits.questions.find((x) => x.ways.some((w) => !w.requires.length)), way = q.ways.find((w) => !w.requires.length);
    for (const p of way.papers) await ev(`window.__stub.give(${J(p)}); 1`);
    await sleep(300);
    await ev(`window.__loops = setInterval(() => { window.__n = (window.__n ?? 1) + 1; window.__stub.loop(window.__n); }, 300); 1`);
    await ev(`window.__stub.autoSolve(${J({ question: q.id })}); 1`);
    let s = null;
    for (const t = Date.now(); Date.now() - t < 120000;) { s = (await statuses()).filter((x) => x.question === q.id).at(-1); if (s && ['done', 'failed'].includes(s.state)) break; await sleep(200); }
    await ev('clearInterval(window.__loops); 1');
    if (s?.state !== 'done') fail(`at the visible pace, with the host's loop changing: ${q.id} ends ${s?.state}${s?.failed ? `: ${s.failed.why}` : ''}`);
    else console.log(`  at the visible pace, the host's loop changing all the while: ${q.id} done`);
}

// ---------- stopped by the host, and by the player ----------
for (const [who, stop] of [['the host', () => ev('window.__stub.autoSolve({ stop: true }); 1')], ['the player', async () => {
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 700, y: 880, button: 'left', clickCount: 1 });
}]]) {
    await fresh();
    await ev('window.__stub.autoSolve({}); 1');
    for (let i = 0; i < 50 && !(await ev(`!!document.querySelector('.autoplay-strip')`)); i++) await sleep(100);
    if (!(await ev(`!!document.querySelector('.autoplay-strip')`))) { fail(`stopped by ${who}: the strip never showed`); continue; }
    await sleep(700);
    await stop();
    const s = await until(['stopped'], 15000);
    if (s.state !== 'stopped') fail(`stopped by ${who}: the page says ${s.state}`);
    if (await ev(`!!document.querySelector('.autoplay-strip') || document.body.classList.contains('autoplaying')`)) fail(`stopped by ${who}: the strip is still there`);
    if (!(await ev('window.__sameLoad === true'))) fail(`stopped by ${who}: the page was reloaded`);
    // And asked again, it starts again.
    const before = (await statuses()).length;
    await ev('window.__stub.autoSolve({ fast: true }); 1');
    for (let i = 0; i < 50 && (await statuses()).length === before; i++) await sleep(100);
    if ((await statuses()).length === before) fail(`stopped by ${who}: asked again, the page says nothing`);
    await ev('window.__stub.autoSolve({ stop: true }); 1');
    await sleep(300);
    if (errors.length) fail(`stopped by ${who}: page error: ${errors.splice(0).join(' | ')}`);
}
await pull();
{
    const X = (await import('./export-visits.mjs')).exportForms(CASE);
    if (X) {
        const named = X.names(JSON.parse(J(wire)));
        if (!wire.length) fail('nothing was heard on the wire');
        if (named.length) fail(`a name went over the wire: ${named.slice(0, 5).join(' | ')}`);
        if (!named.length && wire.length) console.log(`  ${wire.length} events on the wire, no person's name in an id`);
    }
}
console.log(failures ? `${failures} FAILED` : 'ok: the careful reader, asked for by the host, plays in the live save, waits for papers, and stops when told');
ws.close();
process.exit(failures ? 1 : 0);
