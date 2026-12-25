// The saved timeline and the player's questions about it (ui/ask.js; "Played in an Archipelago" in docs/case-format.md),
// through the page: against the stand-in host (`?bridge=stub&stubNew=1`), and playing alone.
//   CASE=<dir> node scripts/saved-timeline-check.mjs
// In an Archipelago: a case only opened is not asked about; one played before is, before anything of it is shown, once
// the host knows its checks; Esc does not answer; the host's request for the careful reader is not taken meanwhile;
// "Keep it" changes nothing in the save, "Clear it" and "Start over…" leave only the page's settings. Alone: no
// question, and "Start over…" clears the player's own save and no other. No browser dialog opens in any of it.
// And the open Settings menu lies on top of the notices, in three columns, tabbed and at a phone's size, and on a phone
// within the screen's width. And a notice of any length leaves every button of the header free, however many rows it has.
// Needs the game served and the headless Chrome (scripts/page-checks.mjs starts both).
const { CASE, CDP, pageUrl } = await import('./case-env.mjs');
const { QUESTIONS, played } = await import('../ui/ask.js');

const J = JSON.stringify, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = CASE.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const THERE = `${key}-world-ap-stub-1`, ALONE = `${key}-world-v2`;
const tabs = await (await fetch(`${CDP}/json`)).json();
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let n = 0; const pending = new Map(), dialogs = [], errors = [];
ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: false }); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((r) => { const id = ++n; pending.set(id, r); ws.send(J({ id, method, params })); });
const ev = async (expression) => { const r = await Promise.race([sleep(20000).then(() => { throw new Error('no answer from the page'); }), send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })]); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval failed'); return r.result?.result?.value; };
await send('Page.enable'); await send('Page.navigate', { url: 'about:blank' }); await sleep(200); await send('Runtime.enable');   // (an earlier page's errors are not this check's)
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
let failures = 0;
const ok = (what, pass, more = '') => { if (!pass) { failures++; console.log(`FAIL ${what}${more ? `: ${more}` : ''}`); } };
const until = async (expression, ms = 10000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) if (await ev(expression).catch(() => false)) return true; return false; };
const BASE = process.env.URL ?? 'http://localhost:8321/';
const url = (...extra) => pageUrl(BASE, extra.join('&'));
const there = (...extra) => url('seed=1', 'iframeId=mystery&bridge=stub', ...extra);
const go = async (address) => { await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: address }); };
const STARTED = `!!document.getElementById('next') && !!window.__ap?.onAutoSolve`, ALONE_STARTED = `window.__ap === null && !!document.querySelector('#story .para, #story p')`;
const BOX = `document.querySelector('dialog.ask[open]')`;
const store = (k) => ev(`localStorage.getItem(${J(k)})`);
const press = (answer) => ev(`${BOX}.querySelector('[data-answer=${answer}]').click(); 1`);
const boxText = () => ev(`${BOX}?.querySelector('p').textContent ?? null`);
const esc = async () => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(150); };
const readOn = async () => { await ev(`document.getElementById('next').click(); 1`); await sleep(200); };
/** The page started with no question; what it shows is there. */
const startsUnasked = async (what, address, started = STARTED) => { await go(address); ok(`${what}: the page starts`, await until(started)); ok(`${what}: nothing is asked`, !(await ev(`!!${BOX}`))); await sleep(300); };

await go(url()); await until(ALONE_STARTED);
await ev('localStorage.clear(); 1');

// --- In an Archipelago.
await startsUnasked('a first game', there('stubNew=1'));
ok('a case only opened counts as not played', !played(JSON.parse((await store(THERE)) ?? '{}')), await store(THERE));
await startsUnasked('opened before, not played', there('stubNew=1'));
await ev(`{ const t = document.getElementById('theme'); t.value = 'dark'; t.dispatchEvent(new Event('change', { bubbles: true })); } 1`);
await readOn();
const before = await store(THERE);
ok('read on, the case counts as played', played(JSON.parse(before)));
await startsUnasked('a host that says nothing of new games', there());
await ev(`localStorage.setItem(${J(THERE)}, ${J(before)}); 1`);

await go(there('stubNew=later'));
await until(`!!window.__stub`); await sleep(1200);
ok('nothing is asked before the host knows its checks', !(await ev(`!!${BOX}`)) && !(await ev(STARTED)));
await ev('window.__stub.checksKnown(); 1');
ok('played before: the question comes', await until(`!!${BOX}`));
ok('its words', (await boxText()) === QUESTIONS.playedBefore.text, await boxText());
ok('its buttons', J(await ev(`[...${BOX}.querySelectorAll('button')].map((b) => b.textContent)`)) === J([QUESTIONS.playedBefore.yes, QUESTIONS.playedBefore.no]));
ok('nothing of the case is shown behind it', await ev(`!document.getElementById('story').textContent.trim() && document.querySelectorAll('#timeline [data-fact]').length === 0`));
await esc(); await esc(); await esc();
ok('Esc does not answer it', await ev(`!!${BOX}`) && !(await ev(STARTED)));
await ev('window.__stub.autoSolve({}); 1'); await sleep(500);
ok('the careful reader is not started, nor answered for', !(await ev(`!!document.querySelector('.autoplay-strip')`)) && (await ev('window.__stub.statuses().length')) === 0);
ok('the save is as it was while the question is open', (await store(THERE)) === before);
// The save at the very answer: read in the turn of the click, before the page goes on.
ok('"Keep it" changes nothing', (await ev(`${BOX}.querySelector('[data-answer=no]').click(); localStorage.getItem(${J(THERE)})`)) === before);
ok('kept: the page starts', await until(STARTED));
ok('kept: the host was not told to clear', (await ev('window.__stub.cleared()')) === 0);
ok('kept: read as far as before', J(JSON.parse(await store(THERE)).log) === J(JSON.parse(before).log));

await ev(`localStorage.setItem(${J(THERE)}, ${J(before)}); 1`);
await go(there('stubNew=1')); await until(`!!${BOX}`); await press('yes');
ok('cleared: the page starts', await until(STARTED)); await sleep(300);
let now = JSON.parse(await store(THERE));
ok('cleared: the host was told once', (await ev('window.__stub.cleared()')) === 1);
ok('cleared: nothing done is left', !played(now), J(now.log));
ok('cleared: the settings are kept', now.theme === 'dark');
// The connection lost with the question open: the host then calls the game `offline:…`. The save is the room's all the same.
await ev(`localStorage.setItem(${J(THERE)}, ${J(before)}); 1`);
await go(there('stubNew=1')); await until(`!!${BOX}`); await ev('window.__stub.drop(); 1'); await press('yes');
ok('dropped while asked: the page starts', await until(STARTED)); await readOn();
ok('dropped while asked: it plays on in the room\'s save', played(JSON.parse(await store(THERE))) && (await ev(`Object.keys(localStorage).filter((k) => /-world-ap-/.test(k)).length`)) === 1, await ev(`Object.keys(localStorage).join(' ')`));
await ev(`localStorage.setItem(${J(THERE)}, ${J(J({ theme: 'dark' }))}); 1`);
await go(there('stubNew=1', 'stubHistory=1'));
ok('a history of the host alone is asked about too', await until(`!!${BOX}`)); await press('no'); await until(STARTED);

// The buttons in Settings. (The stand-in host says after every load that this is a new game; with nothing played
// after "Start over…", and no history of the host's, that asks nothing.)
await startsUnasked('nothing played', there('stubNew=1'));
ok('the autoplay is not offered', await ev(`document.getElementById('autoplay-open').hidden && document.getElementById('autoplay-open').getClientRects().length === 0`));
await readOn();
const played2 = await store(THERE);
await ev(`localStorage.setItem(${J(ALONE)}, '{"para":3}'); document.getElementById('start-over').click(); 1`);
const loops = await ev('window.__ap.visits');
ok('"Start over…" asks in its own box', (await boxText()) === QUESTIONS.startOverThere({ loops }).text, await boxText());
await esc();
ok('Esc cancels it', !(await ev(`!!${BOX}`)) && (await store(THERE)) === played2);
await ev(`window.__before = true; window.__sent = []; { const p = window.postMessage; window.postMessage = (m, ...a) => { if (m?.data?.eventName) sessionStorage.setItem('sent', (sessionStorage.getItem('sent') ?? '') + ' ' + m.data.eventName); return p.call(window, m, ...a); }; } document.getElementById('start-over').click(); 1`);
// A state from the host right after the clearing, as a real host sends one: it must not bring the old timeline back.
await press('yes');
ok('started over: the page loads again', await until(`!window.__before && ${STARTED}`)); await sleep(300);
now = JSON.parse(await store(THERE));
ok('started over: nothing done is left', !played(now), J(now.log));
ok('started over: the settings are kept', now.theme === 'dark');
ok('started over: the host was told, and first that the careful reader has ended', / mystery:autoSolveStatus mystery:clearSaved/.test((await ev(`sessionStorage.getItem('sent')`)) ?? ''), await ev(`sessionStorage.getItem('sent')`));
ok('started over there: the save for playing alone is untouched', (await store(ALONE)) === '{"para":3}');
await ev(`document.getElementById('reset').click(); 1`);
ok('"Reset trust…" asks in its own box', (await boxText()) === QUESTIONS.resetTrust.text); await press('yes');

// --- Alone.
await ev(`localStorage.removeItem(${J(ALONE)}); 1`);
await startsUnasked('alone', url(), ALONE_STARTED);
await ev(`localStorage.setItem(${J(THERE)}, ${J(before)}); 1`);
ok('alone the autoplay is offered', await ev(`!document.getElementById('autoplay-open').hidden`));
await readOn(); await readOn();
ok('alone, read on', played(JSON.parse(await store(ALONE))));
await startsUnasked('alone, played before', url(), ALONE_STARTED);
await ev(`window.__before = true; document.getElementById('start-over').click(); 1`);
ok('alone, "Start over…" has the words it had', (await boxText()) === QUESTIONS.startOver.text); await press('yes');
ok('alone, started over: the page loads again', await until(`!window.__before && ${ALONE_STARTED}`)); await sleep(300);
ok('alone, started over: nothing done is left', !played(JSON.parse(await store(ALONE))));
ok('alone, started over: the game\'s save is untouched', (await store(THERE)) === before);
// From the autoplay, which has a save of its own, it is the player's that is cleared.
await ev(`localStorage.setItem(${J(ALONE)}, ${J(before)}); 1`);
await go(url('autoplay')); await until(`!!document.querySelector('.autoplay-strip')`);
await ev(`window.__before = true; document.getElementById('start-over').click(); 1`); await press('yes');
await until(`!window.__before && document.readyState === 'complete'`); await sleep(300);
ok('started over from the autoplay: the player\'s own save is cleared', !played(JSON.parse(await store(ALONE))));

// The open menu lies on top of the notices (ui/world.css): with the notice of a held paragraph up, a press in the middle
// of either button reaches the button; the menu closed, the notice is on top again.
const topAt = (sel) => ev(`{ const e = document.querySelector(${J(sel)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); t && e.contains(t) ? '' : (t?.closest('[id]')?.id || t?.tagName) ?? 'nothing there'; }`);
for (const [layout, width, height] of [['three', 1400, 900], ['two', 1400, 900], ['one', 390, 844]]) {
    const at = `${layout === 'three' ? 'three columns' : 'tabbed'}, ${width}x${height}`;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await go(url()); await until(ALONE_STARTED);
    await ev(`localStorage.setItem(${J(ALONE)}, ${J(J({ layout }))}); 1`);
    await startsUnasked(at, url(), ALONE_STARTED);
    ok(`${at}: the layout`, (await ev(`document.body.classList.contains('tabbed')`)) === (layout !== 'three'));
    const held = `!document.getElementById('gate-news').hidden`;
    for (let i = 0; i < 60 && !(await ev(held)); i++) await readOn();
    ok(`${at}: a notice is up`, await ev(held));
    await ev(`document.querySelector('#settings > summary').click(); 1`); await sleep(100);
    for (const id of ['reset', 'start-over']) { const over = await topAt(`#${id}`); ok(`${at}: with the notice up, #${id} can be pressed`, over === '', `on top of it: ${over}`); }
    await ev(`document.querySelector('#settings > summary').click(); 1`); await sleep(100);
    const over = await topAt('#gate-news'); ok(`${at}: the menu closed, the notice is on top`, over === '', `on top of it: ${over}`);
}
// On a phone the open menu is within the screen's width, wherever the header's rows put its button, and the page no wider.
await ev(`document.getElementById('settings').open = true; 1`);
for (const width of [320, 360, 390, 430, 600]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false }); await sleep(200);
    const m = await ev(`{ const r = document.querySelector('.settings-panel').getBoundingClientRect(), d = document.documentElement; ({ left: r.left, right: r.right, shown: r.width > 0, page: d.scrollWidth, screen: d.clientWidth }); }`);
    ok(`${width} px wide: the open menu is within the screen`, m.shown && m.left >= 0 && m.right <= m.screen && m.page <= m.screen, J(m));
}
await ev(`document.getElementById('settings').open = false; 1`);
// A notice as long as can be (the gate's, with lines added until its box is at its limit) leaves the header free: every
// button of it is on top at its centre, and a real press of the mouse opens Settings. Also with the header one row
// taller, and with the lock's line above it: the limit is the header's own height, not a number that was right once.
const HEADER = `[...document.querySelectorAll('.top button, .top summary, .top input, .top a')].filter((e) => !e.closest('.settings-panel') && e.getClientRects().length)`;
// (Filled anew at each size: the page draws its notice again when a turned screen changes the layout.)
const fillNotice = () => ev(`{ const g = document.getElementById('gate-news'); g.hidden = false; for (let i = 0; i < 60; i++) g.append(Object.assign(document.createElement('p'), { textContent: 'line' })); } 1`);
const mousePress = async (sel) => {
    const at = await ev(`{ const r = document.querySelector(${J(sel)}).getBoundingClientRect(); ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); }`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await sleep(100);
};
const headerFree = async (at) => {
    await fillNotice(); await sleep(100);
    const m = await ev(`{ const b = document.querySelector('.notices'), r = b.getBoundingClientRect(); ({ full: b.scrollHeight > b.clientHeight, top: r.top, height: r.height, head: document.querySelector('.top').getBoundingClientRect().bottom,
        covered: ${HEADER}.filter((e) => { const q = e.getBoundingClientRect(); return !e.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)); }).map((e) => e.id || e.className || e.tagName) }); }`);
    ok(`${at}: the notice is at its limit`, m.full, J(m));
    ok(`${at}: a long notice covers no button of the header`, m.covered.length === 0, J(m));
    ok(`${at}: the notice has room to be read`, m.height >= 120, J(m));
    const open = `document.getElementById('settings').open`;
    await mousePress('#settings > summary'); ok(`${at}: with a long notice up, the mouse opens Settings`, await ev(open));
    await ev(`${open} = false; 1`);
};
for (const [width, height] of [[320, 568], [360, 640], [390, 844], [568, 320], [844, 390], [1400, 900]]) {
    const at = `${width}x${height}`;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(200);
    await headerFree(at);
    const hide = await topAt('#gate-news [data-gate-hide]'); ok(`${at}: "Hide" is reached by scrolling in the notice`, hide === '', `on top of it: ${hide}`);
}
await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: false });
await ev(`document.querySelector('.top').append(Object.assign(document.createElement('button'), { id: 'one-more', textContent: 'one more', style: 'order: 9; flex: 0 0 100%; height: 48px' })); 1`); await sleep(200);
await headerFree('320x568, a row more in the header');
await go(there()); await until(STARTED);
await ev(`window.__stub.lock('actions', false); 1`); ok('the lock\'s line is up', await until(`document.getElementById('ap-lock')?.offsetHeight > 0`));
await headerFree('320x568, locked');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await ev('localStorage.clear(); sessionStorage.clear(); 1');

ok('no browser dialog opened', dialogs.length === 0, dialogs.join(' | '));
ok('no page error', errors.length === 0, errors.join(' | '));
console.log(failures ? `${failures} FAILED` : 'ok: asked once, before anything is shown; kept or cleared as answered; both buttons work in both places, and no notice covers them or the header');
ws.close();
process.exit(failures ? 1 : 0);
