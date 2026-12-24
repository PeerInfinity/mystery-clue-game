// The page's half of the bridge to an Archipelago (docs/archipelago-plan.md, "The Archipelago side"; docs/case-format.md,
// "Played in an Archipelago"). The page sits in a frame of the Archipelago-CC web client (`?iframeId=<id>`), or in a
// window that client opened (`?windowId=<id>`), and talks
// to it by that client's adapter protocol (its frontend/modules/shared/communicationProtocol.js): window messages
// `{type, clientId, iframeId, windowId, timestamp, data}`. Over it go seven events of the host's event bus:
//   page → host   mystery:requestState   {story, version, settled?}   (`settled`: the page has started in this game, its question about the saved timeline asked or not needed)
//   page → host   mystery:questionSolved {story, questionId}
//   page → host   mystery:clearSaved     {story}   (the player cleared this game's timeline: the host clears what it keeps of the earlier loops, and starts a new one)
//   host → page   mystery:state          {story, version, game, connected, papers, solved, newGame?, history?, loop?, record?, lock?, inOffice?}   (the whole sets, every time; `record`, for a case with a typed present: `[{loop, actions: [{visit, at} | {move, at}]}]`, the loops the host keeps, each visit with the unit it began at;
//                 `lock` 'actions' | 'new-reading' | 'everything' and `inOffice` for a case that is one region of a world: away from
//                 its office the page takes no move and sends no solved question; both absent: never locked)
//                 `newGame`: true while nothing is checked in this game and the page has not `settled` in it, null while the host does not know its
//                 checks yet, else false; `history`: the host held something of an earlier game when it loaded this one; a host that sends neither is never asked about
//   host → page   mystery:refused        {reason, story, version}   (the slot's; reason: no-mystery-world, other-story, other-version)
//   host → page   mystery:autoSolve      {story, question?, fast?, instant?, stop?}   (the careful reader plays in the player's save;
//                 `question`: only that one; `instant`: no pacing and no strip; `stop` ends it)
//   page → host   mystery:autoSolveStatus {story, question?, state, solved, waiting?, failed?}   (state: running, waiting, done, stopped, failed;
//                 `solved` every solved question; `waiting` [{question, ways: [{papers, requires}]}], what each open question still
//                 lacks, way by way; `failed` {move, why})
// A host with no server says `connected: false` and a `game` that begins `offline:`: the page starts on that too, and plays as if connected.
// The page deals only in ids of papers and questions; the host turns them into items and locations. A case that a
// host keeps data of has export ids in place of ids that carry a person's name (engine/export-ids.js): the host
// speaks those, and the page (ui/world.js) turns them into its own as they come in and back as they go out.
// Nothing here touches the document: `win` is the page's window and `target` the host's, so a test can pass its own.

import { bridgeIds } from '../engine/export-ids.js';

/** The host's reasons for refusing, in the player's words. */
const REASONS = { 'no-mystery-world': 'the game loaded there is not a mystery case', 'other-story': 'the slot is for another case', 'other-version': 'the slot was made from another version of this case' };
const message = (type, id, data) => ({ type, clientId: id, iframeId: id, windowId: id, timestamp: Date.now(), data });

/**
 * Connect to the host. `onState(state)` and `onRefused(reason)` are called for each event that names this story.
 * Returns `{solved(questionId), request({settled}), clearSaved(), status(data)}`. The handshake is repeated until the host answers, a heartbeat goes
 * every half minute after, and a host that says the page is no longer registered is greeted again.
 */
export function connect({ win, target, id, mode = 'iframe', origin = '*', story, version, onState, onRefused, onAutoSolve = null, retry = 1000, beat = 30000 }) {
    let ready = false;
    const post = (type, data) => target.postMessage(message(type, id, data), origin);
    const publish = (eventName, eventData) => post('PUBLISH_EVENT_BUS', { eventName, eventData });
    const request = ({ settled = false } = {}) => publish('mystery:requestState', { story, version, ...(settled ? { settled: true } : {}) });
    win.addEventListener('message', (e) => {
        const m = e.data;
        if (!m || typeof m !== 'object' || (m.clientId ?? m.iframeId ?? m.windowId) !== id) return;
        if (m.type === 'ADAPTER_READY' && !ready) {
            ready = true;
            for (const eventName of ['mystery:state', 'mystery:refused', 'mystery:autoSolve']) post('SUBSCRIBE_EVENT_BUS', { eventName });
            post('IFRAME_APP_READY', { timestamp: Date.now() });
            request();
        } else if (m.type === 'CONNECTION_ERROR' && JSON.stringify(m.data ?? '').includes('NOT_REGISTERED')) {
            ready = false;   // dropped by the host (no heartbeat reached it for a minute): the handshake again, and a fresh state
        } else if (m.type === 'EVENT_BUS_MESSAGE') {
            const { eventName, eventData } = m.data ?? {};
            // A refusal names the slot's story, which may be another: it is for this page all the same.
            if (eventName === 'mystery:refused') onRefused(REASONS[eventData?.reason] ?? eventData?.reason ?? 'refused');
            else if (eventName === 'mystery:state' && (eventData?.story == null || eventData.story === story)) onState(eventData ?? {});
            else if (eventName === 'mystery:autoSolve' && (eventData?.story == null || eventData.story === story)) onAutoSolve?.(eventData ?? {});
        }
    });
    // Framed, or opened as a window of its own by the web client's window adapter (`?windowId=`): the same but for the first word.
    const hello = () => post(mode === 'window' ? 'WINDOW_READY' : 'IFRAME_READY', { clientId: id, iframeId: id, windowId: id, version: '1.0.0', capabilities: [mode === 'window' ? 'window-base' : 'iframe-base'] });
    hello();
    win.setInterval(() => { if (!ready) hello(); }, retry);
    // The host drops a client it has not heard from for a minute (its adapter's `checkHeartbeats`).
    win.setInterval(() => { if (ready) post('HEARTBEAT', { timestamp: Date.now() }); }, beat);
    return { solved: (questionId) => publish('mystery:questionSolved', { story, questionId }), request, clearSaved: () => publish('mystery:clearSaved', { story }), status: (data) => publish('mystery:autoSolveStatus', { story, ...data }) };
}

/**
 * What to do with a state from the host: the papers now held (never fewer than before: an item is not taken back),
 * and the solved questions to send again because the host does not list them (a check made while not connected).
 */
export function reconcile(heldBefore, solvedHere, state) {
    const held = [...new Set([...heldBefore, ...(state.papers ?? [])])];
    const fresh = held.filter((p) => !heldBefore.includes(p));
    const resend = state.connected ? solvedHere.filter((q) => !(state.solved ?? []).includes(q)) : [];
    return { held, fresh, resend };
}

/**
 * A host for the checks, in the page's own window (`?bridge=stub`): it answers the handshake and the two events as
 * the real one would, with the papers placed on the questions by `brings` (question id → paper id or null) and those
 * in hand from the start. `game` names the save. `target`: the page's window, when the host is the window that frames
 * it (scripts/fixtures/bridge-host.html). `ids` (engine/export-ids.js `bridgeIds`): the case's export ids, which
 * this host then speaks as a real one does, while a check gives and reads the case's own. `newGame` (true or null) and
 * `history`: said as a real host says them; left out, this host says neither, and the page never asks.
 */
export function stubHost({ win, target = win, id, story, version, game, start, brings, onMessage = null, offline = false, ids = bridgeIds(null), newGame = undefined, history = false }) {
    const solved = new Set(), given = [], statuses = [];
    let loop = 1, lock = null, record = null, settled = false, cleared = 0, fresh = newGame;
    const post = (type, data) => (typeof target === 'function' ? target() : target).postMessage(message(type, id, data), '*');
    const state = () => post('EVENT_BUS_MESSAGE', { eventName: 'mystery:state', eventData: ids.stateOut({ story, version, game, connected: !offline, papers: [...start, ...[...solved].map(brings).filter(Boolean), ...given], solved: [...solved], ...(newGame === undefined ? {} : { newGame: fresh === null ? null : !settled && !solved.size, history }), loop, ...(record ? { record } : {}), ...(lock ?? {}) }) });
    win.addEventListener('message', (e) => {
        const m = e.data;
        if (!m || m.clientId !== id) return;
        onMessage?.(m);
        if (m.type === 'IFRAME_READY' || m.type === 'WINDOW_READY') post('ADAPTER_READY', {});
        if (m.type !== 'PUBLISH_EVENT_BUS') return;
        const { eventName, eventData } = m.data;
        if (eventData.story !== story || eventData.version != null && eventData.version !== version) return post('EVENT_BUS_MESSAGE', { eventName: 'mystery:refused', eventData: { story: eventData.story, reason: 'another story or version' } });
        if (eventName === 'mystery:autoSolveStatus') { statuses.push(ids.statusIn(eventData)); return; }   // heard, and not answered
        if (eventName === 'mystery:requestState' && eventData.settled) settled = true;
        if (eventName === 'mystery:clearSaved') { cleared++; loop = 1; if (record) record = [{ loop: 1, actions: [] }]; }
        if (eventName === 'mystery:questionSolved') solved.add(ids.questionIn(eventData.questionId));
        state();
    });
    // For a case with visits, whose day is played in the host: a paper found there, and the loop it is in.
    // `autoSolve`: the host's request for the careful reader, and what the page has said of it since (`statuses`).
    return { autoSolve: (opts = {}) => post('EVENT_BUS_MESSAGE', { eventName: 'mystery:autoSolve', eventData: { story, ...opts, ...(opts.question != null ? { question: ids.questionOut(opts.question) } : {}) } }), statuses: () => [...statuses], cleared: () => cleared, checksKnown: () => { fresh = true; state(); }, drop: () => { offline = true; game = `offline:${game}`; state(); }, solved: () => [...solved], give: (paper) => { if (!given.includes(paper)) given.push(paper); state(); }, loop: (n) => { loop = n; state(); }, record: (list) => { record = list; state(); }, lock: (kind, inOffice) => { lock = kind ? { lock: kind, inOffice } : null; state(); } };
}
