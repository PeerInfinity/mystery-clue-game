// The rules of one run of a case's day, and a search over its plans, on the export `visits.json` alone
// (scripts/export-visits.mjs): what a host is given, so what is found here holds for a host too. No page code.
//
// A loop's state: `{spent, here, made: [{visit, at} | {move, at}], papers: Set, solved: Set}` (`here`: the region one
// is in, null in a case without regions). `papers` and `solved` are what is known,
// from any loop; a visit made gives its paper at once, and a question is taken as solved as soon as one of its ways
// is all to hand (a player who links at once). The rules, as the page has them (ui/world.js `visitState`):
//   - known at all: every paper of `needs.read` held and every question of `needs.solved` solved;
//   - once a loop;
//   - `after`: every visit of one of its sets made earlier this loop;
//   - `needs.caused`: every one of these effects caused earlier this loop (a visit `causes` effects, which last to
//     the loop's end; finding 201); `shuts`: a visit made shuts those visits for the rest of the loop;
//   - regions (`exp.travel: {start, exits: [{from, to, cost, label?}], regions}`, a visit's `region`; findings 204
//     and 208): a loop begins in `start`. Moving is an act of its own: an exit out of where one is, taken now, for
//     its cost, ending within the day; never a wait. Each direction is its own exit, and a pair with none has no
//     direct way. A visit can be made only in the region one is in: elsewhere it is refused, with the cheapest
//     path there, and nothing is spent;
//   - `window` {from, to}: it can begin at u when from <= u < to; before `from` it waits, and the wait is spent;
//   - it must end within the day.

/** The questions solved with these papers held (a fixpoint over the ways: a way may require other questions). */
export function solvedWith(exp, papers) {
    const solved = new Set();
    for (let grew = true; grew;) {
        grew = false;
        for (const q of exp.questions ?? []) {
            if (solved.has(q.id)) continue;
            if (q.ways.some((w) => w.papers.every((p) => papers.has(p)) && w.requires.every((r) => solved.has(r)))) { solved.add(q.id); grew = true; }
        }
    }
    return solved;
}

/** A loop's first state, knowing these papers. */
export function loopStart(exp, papers = new Set()) {
    const held = new Set(papers);
    return { spent: 0, here: exp.travel?.start ?? null, made: [], papers: held, solved: solvedWith(exp, held) };
}

/**
 * The cheapest path from one region to another by the exits: `{moves: [{to, cost, label?}], cost}`, no moves where
 * the two are one, null where there is no way. One path, so that two who work it out agree: the least cost; of
 * those the fewest moves; of those the one whose exits come first in the case's list (the first exit that differs).
 */
export function pathBetween(travel, from, to) {
    if (from === to) return { moves: [], cost: 0 };
    const exits = travel?.exits ?? [];
    let best = null;
    const better = (a, b) => { if (!b || a.cost !== b.cost) return !b || a.cost < b.cost; if (a.ix.length !== b.ix.length) return a.ix.length < b.ix.length; for (let i = 0; i < a.ix.length; i++) if (a.ix[i] !== b.ix[i]) return a.ix[i] < b.ix[i]; return false; };
    const walk = (at, seen, ix, cost) => {
        if (best && cost > best.cost) return;
        if (at === to) { const c = { ix, cost }; if (better(c, best)) best = c; return; }
        exits.forEach((e, i) => { if (e.from === at && !seen.has(e.to)) walk(e.to, new Set(seen).add(e.to), [...ix, i], cost + e.cost); });
    };
    walk(from, new Set([from]), [], 0);
    return best && { moves: best.ix.map((i) => ({ to: exits[i].to, cost: exits[i].cost, ...(exits[i].label ? { label: exits[i].label } : {}) })), cost: best.cost };
}

/** Whether one can move to the region now: `{ok: true, at, cost}` or `{ok: false, why}` ('no-regions', 'here', 'no-way', 'no-time'). */
export function canMove(exp, state, to) {
    const t = exp.travel;
    if (!t) return { ok: false, why: 'no-regions' };
    if (to === state.here) return { ok: false, why: 'here' };
    const e = (t.exits ?? []).find((x) => x.from === state.here && x.to === to);
    if (!e) return { ok: false, why: 'no-way' };
    if (state.spent + e.cost > exp.day) return { ok: false, why: 'no-time' };
    return { ok: true, at: state.spent, cost: e.cost };
}

/** The state after the move (which must be possible). */
export function makeMove(exp, state, to) {
    const can = canMove(exp, state, to);
    if (!can.ok) throw new Error(`move to ${to}: ${can.why}`);
    return { ...state, spent: can.at + can.cost, here: to, made: [...state.made, { move: to, at: can.at }] };
}

/** The state once one has gone by the cheapest path to the region of a visit (the state itself where one is there), or null where one cannot get there. */
export function reach(exp, state, id) {
    const v = exp.visits.find((x) => x.id === id);
    if (!exp.travel || !v || v.region == null || v.region === state.here) return state;
    const p = pathBetween(exp.travel, state.here, v.region);
    if (!p) return null;
    let s = state;
    for (const m of p.moves) { if (!canMove(exp, s, m.to).ok) return null; s = makeMove(exp, s, m.to); }
    return s;
}

/** Whether the visit can be made now: `{ok: true, at, wait}` (the unit it would begin at) or `{ok: false, why}`. */
export function canVisit(exp, state, id) {
    const v = exp.visits.find((x) => x.id === id);
    if (!v) return { ok: false, why: 'unknown' };
    if (!v.needs.read.every((p) => state.papers.has(p)) || !v.needs.solved.every((q) => state.solved.has(q))) return { ok: false, why: 'not-known' };
    const made = new Set(state.made.map((m) => m.visit));
    if (made.has(id)) return { ok: false, why: 'made' };
    if (v.after.length && !v.after.some((set) => set.every((a) => made.has(a)))) return { ok: false, why: 'after' };
    const done = exp.visits.filter((x) => made.has(x.id));
    if (done.some((x) => (x.shuts ?? []).includes(id))) return { ok: false, why: 'shut' };
    if (!(v.needs.caused ?? []).every((e) => done.some((x) => (x.causes ?? []).includes(e)))) return { ok: false, why: 'not-caused' };
    if (exp.travel && v.region != null && v.region !== state.here) {
        const p = pathBetween(exp.travel, state.here, v.region);
        return { ok: false, why: 'elsewhere', region: v.region, path: p ? p.moves.map((m) => m.to) : null, move: p ? p.cost : null };
    }
    const from = v.window?.from ?? 0, to = v.window?.to ?? exp.day;
    if (state.spent >= to) return { ok: false, why: 'too-late' };
    const at = Math.max(state.spent, from);
    if (at + v.cost > exp.day) return { ok: false, why: 'no-time' };
    return { ok: true, at, wait: at - state.spent };
}

/** The state after the visit (which must be possible). */
export function makeVisit(exp, state, id) {
    const can = canVisit(exp, state, id);
    if (!can.ok) throw new Error(`${id}: ${can.why}`);
    const v = exp.visits.find((x) => x.id === id), papers = new Set(state.papers).add(v.paper.id);
    return { spent: can.at + v.cost, here: state.here, made: [...state.made, { visit: id, at: can.at }], papers, solved: solvedWith(exp, papers) };
}

/**
 * A record played: `actions` (`[{visit, at?} | {move, at?}]`) from a loop's start with these papers known. Any act
 * that can be made is, a move to no purpose or by a dearer way too. `{ok: true, state, states}` (the state after
 * each act), or `{ok: false, index, why, state, states}` at the first act that cannot be made; an `at` that is not
 * the unit the act begins at is `why: 'at'`, with the unit it would (`at`).
 */
export function replay(exp, papers, actions) {
    let state = loopStart(exp, papers);
    const states = [];
    for (const [index, a] of actions.entries()) {
        const move = a.move != null, can = move ? canMove(exp, state, a.move) : canVisit(exp, state, a.visit);
        if (!can.ok) return { ok: false, index, why: can.why, state, states };
        if (a.at != null && a.at !== can.at) return { ok: false, index, why: 'at', at: can.at, state, states };
        state = move ? makeMove(exp, state, a.move) : makeVisit(exp, state, a.visit);
        states.push(state);
    }
    return { ok: true, state, states };
}

/**
 * Every loop that can be played from a state, each as its final state (every prefix of a loop is a loop too). Of
 * moves, only the cheapest path to a visit that is then made: a move with no visit after it, or a dearer way, gains
 * nothing that waiting would not (a visit waits for its window anyway), so no set of papers is lost. (True while a
 * move has no effect but time and place.) `replay` plays the others.
 */
export function* loops(exp, state) {
    yield state;
    for (const v of exp.visits) {
        const there = reach(exp, state, v.id);
        if (there && canVisit(exp, there, v.id).ok) yield* loops(exp, makeVisit(exp, there, v.id));
    }
}

const keyOf = (set) => [...set].sort().join(' ');

/**
 * The fewest loops to the goal's answer from nothing known, with one loop's visits for each: `{loops: [[{visit, at}]]}`,
 * with its moves (`{move, at}`), or null when no number of loops reaches it. A search over what is known (the papers held); a loop is taken whole.
 */
export function fewestLoops(exp) {
    const goal = exp.goal.question, start = new Set();
    const seen = new Map([[keyOf(start), null]]);
    let layer = [start];
    while (layer.length) {
        const next = [];
        for (const papers of layer) {
            for (const end of loops(exp, loopStart(exp, papers))) {
                const k = keyOf(end.papers);
                if (seen.has(k)) continue;
                seen.set(k, { from: keyOf(papers), made: end.made });
                if (end.solved.has(goal)) {
                    const out = [];
                    for (let at = k; seen.get(at); at = seen.get(at).from) out.unshift(seen.get(at).made);
                    return { loops: out };
                }
                next.push(end.papers);
            }
        }
        layer = next;
    }
    return null;
}

/**
 * The last loop as a puzzle, measured. With every paper known, the ways to make the visit `target` in one loop:
 * `{sets: [{visits, orders: [[{visit, at} | {move, at}]], of, ends}]}`, one entry for each smallest set of visits that does it
 * (no visit of it can be left out), with the orders of that set that work, out of how many orders the set has, and
 * the earliest hour the target can end at. One order of two or three visits is no puzzle; few of many is one.
 */
export function lastLoop(exp, target) {
    const all = new Set(exp.visits.map((v) => v.paper.id));
    const bySet = new Map();
    for (const end of loops(exp, loopStart(exp, all))) {
        if (end.made.at(-1)?.visit !== target) continue;
        const k = keyOf(end.made.filter((m) => m.visit != null).map((m) => m.visit));
        if (!bySet.has(k)) bySet.set(k, []);
        bySet.get(k).push(end);
    }
    const sets = [...bySet.keys()].map((k) => k.split(' '));
    const smallest = sets.filter((s) => !sets.some((t) => t.length < s.length && t.every((x) => s.includes(x))));
    const fact = (n) => (n <= 1 ? 1 : n * fact(n - 1));
    return {
        sets: smallest.map((s) => {
            const ends = bySet.get(keyOf(s));
            return { visits: s, orders: ends.map((e) => e.made), of: fact(s.length - 1), ends: Math.min(...ends.map((e) => e.spent)) };
        }),
    };
}

/** The closing visits: those the goal's answer needs a paper of, that must come after others (or after an effect caused) in the same loop. */
export function closingVisits(exp) {
    const papers = new Set(exp.goal.ways.flatMap((w) => w.papers));
    return exp.visits.filter((v) => papers.has(v.paper.id) && (v.after.length || (v.needs.caused ?? []).length)).map((v) => v.id);
}
