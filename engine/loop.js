// The rules of one run of a case's day, and a search over its plans, on the export `visits.json` alone
// (scripts/export-visits.mjs): what a host is given, so what is found here holds for a host too. No page code.
//
// A loop's state: `{spent, made: [{visit, at}], papers: Set, solved: Set}`. `papers` and `solved` are what is known,
// from any loop; a visit made gives its paper at once, and a question is taken as solved as soon as one of its ways
// is all to hand (a player who links at once). The rules, as the page has them (ui/world.js `visitState`):
//   - known at all: every paper of `needs.read` held and every question of `needs.solved` solved;
//   - once a loop;
//   - `after`: every visit of one of its sets made earlier this loop;
//   - `needs.caused`: every one of these effects caused earlier this loop (a visit `causes` effects, which last to
//     the loop's end; finding 201); `shuts`: a visit made shuts those visits for the rest of the loop;
//   - regions (`exp.travel: {start, cost, between}`, a visit's `region`; finding 204): a loop begins in `start`, and a
//     visit in another region than the last one made takes the cost of moving first, before any wait;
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
    return { spent: 0, made: [], papers: held, solved: solvedWith(exp, held) };
}

/** The units it takes to get to a visit from where the loop stands: the region of the last visit made, or the start. */
function moveTo(exp, state, v) {
    const t = exp.travel;
    if (!t) return 0;
    const last = state.made.at(-1), here = last ? exp.visits.find((x) => x.id === last.visit).region : t.start, there = v.region;
    if (here == null || there == null || here === there) return 0;
    return (t.between ?? []).find((b) => (b.a === here && b.b === there) || (b.b === here && b.a === there))?.cost ?? t.cost ?? 1;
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
    const from = v.window?.from ?? 0, to = v.window?.to ?? exp.day;
    const move = moveTo(exp, state, v), arrive = state.spent + move;
    if (arrive >= to) return { ok: false, why: 'too-late' };
    const at = Math.max(arrive, from);
    if (at + v.cost > exp.day) return { ok: false, why: 'no-time' };
    return { ok: true, at, wait: at - arrive, move };
}

/** The state after the visit (which must be possible). */
export function makeVisit(exp, state, id) {
    const can = canVisit(exp, state, id);
    if (!can.ok) throw new Error(`${id}: ${can.why}`);
    const v = exp.visits.find((x) => x.id === id), papers = new Set(state.papers).add(v.paper.id);
    return { spent: can.at + v.cost, made: [...state.made, { visit: id, at: can.at }], papers, solved: solvedWith(exp, papers) };
}

/** Every loop that can be played from a state, each as its final state (every prefix of a loop is a loop too). */
export function* loops(exp, state) {
    yield state;
    for (const v of exp.visits) if (canVisit(exp, state, v.id).ok) yield* loops(exp, makeVisit(exp, state, v.id));
}

const keyOf = (set) => [...set].sort().join(' ');

/**
 * The fewest loops to the goal's answer from nothing known, with one loop's visits for each: `{loops: [[{visit, at}]]}`,
 * or null when no number of loops reaches it. A search over what is known (the papers held); a loop is taken whole.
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
 * `{sets: [{visits, orders: [[{visit, at}]], of, ends}]}`, one entry for each smallest set of visits that does it
 * (no visit of it can be left out), with the orders of that set that work, out of how many orders the set has, and
 * the earliest hour the target can end at. One order of two or three visits is no puzzle; few of many is one.
 */
export function lastLoop(exp, target) {
    const all = new Set(exp.visits.map((v) => v.paper.id));
    const bySet = new Map();
    for (const end of loops(exp, loopStart(exp, all))) {
        if (end.made.at(-1)?.visit !== target) continue;
        const k = keyOf(end.made.map((m) => m.visit));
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
