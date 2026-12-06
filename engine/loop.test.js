import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canVisit, closingVisits, fewestLoops, lastLoop, loopStart, makeVisit, solvedWith } from './loop.js';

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
    assert.deepEqual(early, { ok: true, at: 1, wait: 1, move: 0 });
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

test('regions: a visit in another region than the last takes the way there first, before any wait', () => {
    const v = (id, region, x = {}) => ({ id, label: id, cost: 1, after: [], needs: { read: [], solved: [] }, paper: { id, title: id }, region, ...x });
    const fx = {
        day: 6, questions: [{ id: 'q', ways: [{ papers: ['far'], requires: [] }] }], goal: { question: 'q', ways: [{ papers: ['far'], requires: [] }] },
        travel: { start: 'town', cost: 1, between: [{ a: 'town', b: 'island', cost: 3 }] },
        visits: [v('a', 'town'), v('b', 'town'), v('mill', 'mill', { window: { from: 3, to: 4 } }), v('far', 'island')],
    };
    const s0 = loopStart(fx);
    assert.deepEqual(canVisit(fx, s0, 'a'), { ok: true, at: 0, wait: 0, move: 0 }, 'the loop begins in town');
    const a = makeVisit(fx, s0, 'a');
    assert.equal(canVisit(fx, a, 'b').move, 0, 'within a region moving is free');
    assert.deepEqual(canVisit(fx, a, 'mill'), { ok: true, at: 3, wait: 1, move: 1 }, 'the way first, then the wait');
    assert.deepEqual(canVisit(fx, a, 'far'), { ok: true, at: 4, wait: 0, move: 3 }, "a pair's own cost");
    const far = makeVisit(fx, a, 'far');
    assert.equal(far.spent, 5);
    assert.equal(canVisit(fx, far, 'b').why, 'too-late', 'and the way back is three more: the loop is over before one is there');
    assert.equal(canVisit(fx, makeVisit(fx, makeVisit(fx, makeVisit(fx, s0, 'a'), 'b'), 'far'), 'mill').why, 'too-late', 'too late by the time one is there');
});
