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
