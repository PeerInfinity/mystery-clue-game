import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canMove, canVisit, closingVisits, fewestLoops, lastLoop, loopStart, loops, makeMove, makeVisit, pathBetween, reach, replay, solvedWith } from './loop.js';

const visit = (id, o = {}) => ({ id, cost: 1, after: [], needs: { read: [], solved: [] }, paper: { id }, ...o });
// A day of 3: `a` any time; `b` only in the first hour; `c` from the second hour; `end` after all three.
const exp = {
    day: 3, unit: 'hour',
    visits: [visit('a'), visit('b', { window: { from: 0, to: 1 } }), visit('c', { window: { from: 1, to: 3 }, needs: { read: ['a'], solved: [] } }), visit('end', { after: [['b', 'c']], needs: { read: [], solved: ['q.one'] } })],
    questions: [{ id: 'q.one', ways: [{ papers: ['a'], requires: [] }] }, { id: 'q.goal', ways: [{ papers: ['end'], requires: ['q.one'] }] }],
    goal: { question: 'q.goal', ways: [{ papers: ['end'], requires: ['q.one'] }] },
};

test('a question is solved when one of its ways is to hand', () => {
    assert.deepEqual([...solvedWith(exp, new Set(['a']))], ['q.one']);
    assert.deepEqual([...solvedWith(exp, new Set(['end']))], []);
    assert.deepEqual([...solvedWith(exp, new Set(['a', 'end']))].sort(), ['q.goal', 'q.one']);
});

test('the rules of a visit: known, once, after, the window with its wait, the end of the day', () => {
    const s0 = loopStart(exp);
    assert.equal(canVisit(exp, s0, 'c').why, 'not-known');
    assert.equal(canVisit(exp, s0, 'end').why, 'not-known');
    const s1 = makeVisit(exp, s0, 'a');
    assert.equal(canVisit(exp, s1, 'a').why, 'made');
    assert.equal(canVisit(exp, s1, 'b').why, 'too-late');
    assert.equal(canVisit(exp, s1, 'end').why, 'after');
    const early = canVisit(exp, loopStart(exp, new Set(['a'])), 'c');
    assert.deepEqual(early, { ok: true, at: 1, wait: 1 });
    const s3 = makeVisit(exp, makeVisit(exp, makeVisit(exp, loopStart(exp, new Set(['a'])), 'b'), 'c'), 'a');
    assert.equal(s3.spent, 3);
    assert.equal(canVisit(exp, s3, 'end').why, 'too-late');
});

test('the fewest loops, and the last loop measured', () => {
    // Loop 1 learns `a`; loop 2 is b, c, end and nothing else fits.
    const few = fewestLoops(exp);
    assert.equal(few.loops.length, 2);
    assert.deepEqual(few.loops[1].map((m) => m.visit), ['b', 'c', 'end']);
    assert.deepEqual(closingVisits(exp), ['end']);
    const { sets } = lastLoop(exp, 'end');
    assert.equal(sets.length, 1);
    assert.deepEqual(sets[0].visits, ['b', 'c', 'end']);
    assert.equal(sets[0].orders.length, 1);
    assert.equal(sets[0].of, 2);
    assert.equal(sets[0].ends, 3);
});

test('every case with visits reaches its goal in some number of loops', () => {
    const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'cases', 'miniatures');
    for (const d of fs.readdirSync(root)) {
        const f = path.join(root, d, 'visits.json');
        if (fs.existsSync(f)) assert.ok(fewestLoops(JSON.parse(fs.readFileSync(f, 'utf8'))), d);
    }
});

test('effects: a visit needs something caused this loop, and a visit made shuts another', () => {
    const v = (id, x = {}) => ({ id, label: id, cost: 1, after: [], needs: { read: [], solved: [] }, paper: { id, title: id }, ...x });
    const fx = {
        day: 4, questions: [{ id: 'q', ways: [{ papers: ['find'], requires: [] }] }], goal: { question: 'q', ways: [{ papers: ['find'], requires: [] }] },
        visits: [v('open', { causes: ['gate'] }), v('force', { causes: ['gate'], shuts: ['ask'] }), v('ask'), v('find', { needs: { read: [], solved: [], caused: ['gate'] } })],
    };
    const s0 = loopStart(fx);
    assert.equal(canVisit(fx, s0, 'find').why, 'not-caused');
    assert.equal(canVisit(fx, makeVisit(fx, s0, 'open'), 'find').ok, true, 'either visit that causes it will do');
    const forced = makeVisit(fx, s0, 'force');
    assert.equal(canVisit(fx, forced, 'find').ok, true);
    assert.equal(canVisit(fx, forced, 'ask').why, 'shut');
    assert.equal(canVisit(fx, makeVisit(fx, s0, 'ask'), 'force').ok, true, 'what is shut is shut from then on, not before');
    assert.equal(canVisit(fx, loopStart(fx), 'ask').ok, true, 'and a new loop opens it again');
    assert.deepEqual(closingVisits(fx), ['find']);
    assert.deepEqual(lastLoop(fx, 'find').sets.map((s) => s.visits).sort(), [['find', 'force'], ['find', 'open']]);
});

test('regions: moving is an act of its own, by an exit; a visit is made only where one is', () => {
    const v = (id, region, x = {}) => ({ id, label: id, cost: 1, after: [], needs: { read: [], solved: [] }, paper: { id, title: id }, region, ...x });
    const ex = (from, to, cost, label) => ({ from, to, cost, ...(label ? { label } : {}) });
    const fx = {
        day: 8, questions: [{ id: 'q', ways: [{ papers: ['far'], requires: [] }] }], goal: { question: 'q', ways: [{ papers: ['far'], requires: [] }] },
        // No direct way between the mill and the island; the island is dearer to leave than to reach.
        travel: { start: 'town', exits: [ex('town', 'mill', 1), ex('mill', 'town', 1), ex('town', 'island', 3, 'Row out to the island'), ex('island', 'town', 4)] },
        visits: [v('a', 'town'), v('b', 'town'), v('mill', 'mill', { window: { from: 3, to: 4 } }), v('far', 'island')],
    };
    const s0 = loopStart(fx);
    assert.equal(s0.here, 'town', 'the loop begins at the start');
    assert.deepEqual(canVisit(fx, s0, 'a'), { ok: true, at: 0, wait: 0 });
    assert.deepEqual(canVisit(fx, s0, 'mill'), { ok: false, why: 'elsewhere', region: 'mill', path: ['mill'], move: 1 }, 'elsewhere: refused, with the way, and nothing spent');
    assert.deepEqual(canMove(fx, s0, 'town'), { ok: false, why: 'here' });
    assert.deepEqual(canMove(fx, makeMove(fx, s0, 'mill'), 'island'), { ok: false, why: 'no-way' }, 'a pair with no exit has no direct way');
    assert.deepEqual(pathBetween(fx.travel, 'mill', 'island'), { moves: [{ to: 'town', cost: 1 }, { to: 'island', cost: 3, label: 'Row out to the island' }], cost: 4 }, 'but a path of two moves');
    assert.equal(pathBetween(fx.travel, 'island', 'town').cost, 4, 'each direction has its own cost');
    // A move takes its time and waits for nothing; the visit then waits for its window.
    const m = makeMove(fx, makeVisit(fx, s0, 'a'), 'mill');
    assert.deepEqual([m.spent, m.here, m.made.at(-1)], [2, 'mill', { move: 'mill', at: 1 }]);
    assert.deepEqual(canVisit(fx, m, 'mill'), { ok: true, at: 3, wait: 1 });
    assert.deepEqual(canMove(fx, { ...s0, spent: 6 }, 'island'), { ok: false, why: 'no-time' }, 'a move must end within the day');
    // Replay plays any record: a move, no visit, a move back; and says the unit each act begins at.
    const r = replay(fx, new Set(), [{ move: 'mill', at: 0 }, { move: 'town', at: 1 }, { visit: 'a', at: 2 }]);
    assert.deepEqual([r.ok, r.state.spent, r.state.here, r.states.map((s) => s.spent)], [true, 3, 'town', [1, 2, 3]]);
    assert.deepEqual((({ ok, index, why, at }) => ({ ok, index, why, at }))(replay(fx, new Set(), [{ move: 'mill', at: 0 }, { visit: 'a', at: 1 }])), { ok: false, index: 1, why: 'elsewhere', at: undefined });
    assert.deepEqual((({ ok, index, why, at }) => ({ ok, index, why, at }))(replay(fx, new Set(), [{ move: 'mill', at: 0 }, { visit: 'mill', at: 1 }])), { ok: false, index: 1, why: 'at', at: 3 }, 'an `at` that is not when the act begins');
    assert.equal(replay(fx, new Set(), [{ move: 'town' }]).why, 'here');
    // The search moves only by the cheapest path to a visit it then makes: every move is followed by a visit there or by the next move of its path.
    const all = [...loops(fx, s0)];
    assert.ok(all.every((e) => e.made.every((x, i) => x.move == null || e.made.slice(i + 1).some((y) => y.visit != null))), 'no loop ends on a move');
    assert.ok(all.some((e) => JSON.stringify(e.made) === JSON.stringify([{ move: 'mill', at: 0 }, { visit: 'mill', at: 3 }, { move: 'town', at: 4 }, { move: 'island', at: 5 }, { visit: 'far', at: 8 }])) === false, 'the island by way of the town would end after the day');
    assert.ok(all.some((e) => JSON.stringify(e.made) === JSON.stringify([{ visit: 'a', at: 0 }, { move: 'island', at: 1 }, { visit: 'far', at: 4 }])));
    assert.equal(fewestLoops(fx).loops.length, 1);
});

test('the cheapest path: the least cost, then the fewest moves, then the exits in the order of the case', () => {
    const ex = (from, to, cost) => ({ from, to, cost });
    const tie = { exits: [ex('a', 'b', 1), ex('b', 'c', 2), ex('a', 'c', 3), ex('a', 'd', 1), ex('d', 'c', 2)] };
    assert.deepEqual(pathBetween(tie, 'a', 'c').moves.map((m) => m.to), ['c'], 'a tie of cost: the fewer moves');
    const two = { exits: [ex('a', 'd', 1), ex('d', 'c', 2), ex('a', 'b', 1), ex('b', 'c', 2)] };
    assert.deepEqual(pathBetween(two, 'a', 'c').moves.map((m) => m.to), ['d', 'c'], 'a tie of both: the exit listed first');
    assert.deepEqual(pathBetween({ exits: [ex('a', 'b', 1), ex('b', 'c', 1), ex('a', 'c', 5)] }, 'a', 'c').moves.map((m) => m.to), ['b', 'c'], 'a cheaper way round is taken');
    assert.equal(pathBetween(tie, 'c', 'a'), null, 'no way');
    assert.deepEqual(pathBetween(tie, 'a', 'a'), { moves: [], cost: 0 });
});

test('The Last Tide, measured: a move, no visit, a move back; and a path of several moves', () => {
    const exp = JSON.parse(fs.readFileSync(new URL('../cases/miniatures/last-tide/visits.json', import.meta.url), 'utf8'));
    const all = new Set(exp.visits.map((x) => x.paper.id));
    const plain = replay(exp, all, [{ visit: 'keybook' }]), round = replay(exp, all, [{ move: 'town' }, { move: 'quay' }, { visit: 'keybook' }]);
    assert.deepEqual(plain.state.made, [{ visit: 'keybook', at: 0 }]);
    assert.deepEqual(round.state.made, [{ move: 'town', at: 0 }, { move: 'quay', at: 1 }, { visit: 'keybook', at: 2 }], 'the quay, the upper town, the quay again, then the key book: an hour later');
    assert.deepEqual([plain.state.spent, round.state.spent, round.state.here], [1, 3, 'quay']);
    // With the direct way between the upper town and the boatyard taken out, the path is by the quay: two moves.
    const cut = { ...exp, travel: { ...exp.travel, exits: exp.travel.exits.filter((e) => !(e.from === 'town' && e.to === 'yard')) } };
    assert.deepEqual(pathBetween(exp.travel, 'town', 'yard').moves.map((m) => m.to), ['yard'], 'as the case stands the direct way ties with the way round (3), and the fewer moves win');
    assert.deepEqual(pathBetween(cut.travel, 'town', 'yard'), { moves: [{ to: 'quay', cost: 1 }, { to: 'yard', cost: 2 }], cost: 3 });
    const s = makeMove(cut, loopStart(cut, all), 'town');
    assert.deepEqual(canVisit(cut, s, 'yard_no'), { ok: false, why: 'elsewhere', region: 'yard', path: ['quay', 'yard'], move: 3 });
    assert.deepEqual(reach(cut, s, 'yard_no').made, [{ move: 'town', at: 0 }, { move: 'quay', at: 1 }, { move: 'yard', at: 2 }]);
});
