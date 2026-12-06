import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, verdict, problems, spare, premiseIds, ways } from './implications.js';

const OBS = [
    { id: 'o.out', q: 'q.cart', says: 'the cart went out by the town gate' },
    { id: 'o.inside', q: 'q.cart', says: 'the berths lie inside the quay gate' },
    { id: 'o.note', q: 'q.cart', says: 'he writes of casks going to his cellar' },
    { id: 'o.limp', q: 'q.who', says: 'he could not have carried it', against: ['tanner'] },
    { id: 'o.cart', q: 'q.who', says: 'the casks went to the cellar' },
];
const IMP = [
    { id: 'i.not_ship', q: 'q.cart', from: ['o.out', 'o.inside'], says: 'the cart was not going to a vessel', rules_out: ['berths'] },
    { id: 'i.cellar', q: 'q.cart', from: ['o.out', 'o.note'], says: 'the casks went to the cellar', concludes: 'cellar' },
    { id: 'i.deeper', q: 'q.who', from: ['i.cellar', { solved: 'q.cart' }], says: 'so the merchant had them', concludes: 'ward' },
];
const VALUES = { 'q.cart': ['something else', 'cellar', 'berths'], 'q.who': ['something else', 'ward', 'tanner'] };
const shown = (...ids) => (id) => ids.includes(id);

test('an implication holds when all its premises are shown, and what follows from it after it', () => {
    assert.deepEqual(derive(IMP, shown('o.out'), () => false), []);
    assert.deepEqual(derive(IMP, shown('o.out', 'o.inside'), () => false).map((i) => i.id), ['i.not_ship']);
    assert.deepEqual(derive(IMP, shown('o.out', 'o.note'), () => false).map((i) => i.id), ['i.cellar']);
    assert.deepEqual(derive(IMP, shown('o.out', 'o.note'), (q) => q === 'q.cart').map((i) => i.id), ['i.cellar', 'i.deeper']);
    assert.deepEqual(premiseIds(IMP[2], () => true), ['i.cellar', 'solved:q.cart']);
    const any = [{ id: 'i.a', q: 'q.cart', from: [{ any: ['o.out', 'o.note'] }], says: 'x' }];
    assert.equal(derive(any, shown('o.note'), () => false).length, 1);
    assert.equal(derive(any, shown('o.inside'), () => false).length, 0);
});

test('an answer is known by an implication that concludes it, or as the one answer left', () => {
    const v = (q, ids, solved = () => false) => verdict(q, VALUES[q], derive(IMP, shown(...ids), solved));
    // Ruled out, and nothing concluded: the question stays open.
    let r = v('q.cart', ['o.out', 'o.inside']);
    assert.deepEqual([[...r.ruled], r.concluded], [['berths'], null]);
    // Concluded without the piece that rules the other answer out: every other answer is crossed out with it.
    r = v('q.cart', ['o.out', 'o.note']);
    assert.deepEqual([r.concluded, r.by, [...r.ruled].sort()], ['cellar', 'implication', ['berths', 'something else']]);
    // An observation's own `against` is a label and rules nothing out; the one answer left is concluded only when
    // every other is ruled out ("something else" too).
    r = v('q.who', ['o.limp']);
    assert.deepEqual([[...r.ruled], r.concluded], [[], null]);
    const out = (vs) => [{ id: 'i.x', q: 'q.x', from: ['o'], says: 's', rules_out: vs }];
    let two = verdict('q.x', ['something else', 'a', 'b'], out(['a']));
    assert.deepEqual([two.concluded, two.by], [null, null]);
    two = verdict('q.x', ['something else', 'a', 'b'], out(['a', 'something else']));
    assert.deepEqual([two.concluded, two.by], ['b', 'elimination']);
});

test('the checks: references, right and wrong answers, and an answer that never follows', () => {
    const qs = [{ id: 'q.cart' }, { id: 'q.who' }];
    const right = (q) => (q === 'q.cart' ? ['cellar'] : ['ward']), values = (q) => VALUES[q];
    assert.deepEqual(problems(IMP, OBS, qs, right, values), []);
    const bad = [...IMP, { id: 'i.bad', q: 'q.cart', from: ['o.nowhere'], says: 'x', rules_out: ['cellar'] }, { id: 'i.loop', q: 'q.who', from: ['i.loop'], says: 'y', concludes: 'tanner' }];
    const errs = problems(bad, OBS, qs, right, values).join('\n');
    assert.match(errs, /i\.bad: no statement o\.nowhere/);
    assert.match(errs, /i\.bad: rules out cellar, a right answer/);
    assert.match(errs, /i\.loop: concludes tanner, not a right answer/);
    assert.match(errs, /i\.loop: never holds/);
    assert.match(problems([IMP[0]], OBS, qs, right, values).join('\n'), /q\.cart: with everything shown, no answer follows/);
});

test('the observations an answer can do without', () => {
    assert.deepEqual(spare(IMP, OBS, 'q.cart', VALUES['q.cart']), { needed: ['o.out', 'o.note'], spare: ['o.inside'] });
});

test('every way to an answer: the smallest sets of statements it follows from', () => {
    assert.deepEqual(ways(IMP, 'q.cart', VALUES['q.cart'], ['cellar']), [['o.note', 'o.out']]);
    assert.deepEqual(ways(IMP, 'q.who', VALUES['q.who'], ['ward']), [['o.note', 'o.out', 'solved:q.cart']]);
    // Two ways (an implication for each, and any one of two premises), and a way by ruling the others out.
    const or = [
        { id: 'i.a', q: 'q.x', from: [{ any: ['o.1', 'o.2'] }, 'o.3'], says: 'a', concludes: 'x' },
        { id: 'i.b', q: 'q.x', from: ['o.4'], says: 'b', concludes: 'x' },
        { id: 'i.c', q: 'q.x', from: ['o.4', 'o.5'], says: 'c', concludes: 'x' },      // contains a smaller way: left out
        { id: 'i.d', q: 'q.x', from: ['o.6'], says: 'd', rules_out: ['y'] },
        { id: 'i.e', q: 'q.x', from: ['o.7'], says: 'e', rules_out: ['z'] },
    ];
    assert.deepEqual(ways(or, 'q.x', ['x', 'y', 'z'], ['x']), [['o.4'], ['o.1', 'o.3'], ['o.2', 'o.3'], ['o.6', 'o.7']]);
    // Every way found is a way (the answer follows from exactly those statements), and no smaller one is.
    for (const w of ways(or, 'q.x', ['x', 'y', 'z'], ['x'])) {
        assert.equal(verdict('q.x', ['x', 'y', 'z'], derive(or, (id) => w.includes(id), () => false)).concluded, 'x');
        for (const out of w) assert.equal(verdict('q.x', ['x', 'y', 'z'], derive(or, (id) => w.includes(id) && id !== out, () => false)).concluded, null);
    }
    assert.deepEqual(ways([or[3]], 'q.x', ['x', 'y', 'z'], ['x']), []);
});

test('what follows as assertions: answers, the states they are, typed statements and statements denied by name', async () => {
    const { derivedAssertions, strength, supportIds } = await import('./implications.js');
    const { contradictions, assertions } = await import('./world.js');
    const data = {
        entities: [{ id: 'town', kind: 'place' }, { id: 'mole', kind: 'place', within: 'town' }, { id: 'inn', kind: 'place', within: 'town' }, { id: 'house', kind: 'place', within: 'town' }, { id: 'watch', kind: 'person' }, { id: 'clerk', kind: 'person' }, { id: 'figure', kind: 'person' }],
        moves: [], times: [{ id: 't1' }, { id: 't2', after: 't1' }, { id: 't3', after: 't2' }],
        accounts: [], narrators: [{ id: 'n' }],
        facts: [
            { id: 'f.seen', of: 'watch', attr: 'location', value: 'mole', time: { from: 't1', to: 't3' }, para: 1 },
            { id: 'f.said', of: 'watch', attr: 'location', value: 'house', time: { from: 't1', to: 't3' }, para: 1, truth: false },
            { id: 'f.rounds', of: 'watch', attr: 'round', value: 'made', time: { from: 't1', to: 't3' }, para: 1, truth: false },
            { id: 'f.ledger', of: 'clerk', attr: 'action', value: 'ships the casks, by the ledger', time: { at: 't2' }, para: 1, truth: false },
            { id: 'f.was_clerk', of: 'figure', attr: 'identity', value: 'watch', time: { at: 't2' }, para: 1, truth: false },
        ],
        questions: [
            { id: 'q.where', entry: { of: 'watch', attr: 'location', time: { from: 't1', to: 't3' } }, possibilities: [{ value: 'mole' }, { value: 'inn' }, { value: 'house' }], answer: 'mole' },
            { id: 'q.fig', entry: { of: 'figure', attr: 'identity', time: { at: 't2' } }, possibilities: [{ value: 'watch' }, { value: 'clerk' }], answer: 'clerk' },
            { id: 'q.text', entry: { of: 'house', attr: 'condition', time: { after: 't1', before: 't3' } }, possibilities: [{ value: 'yes' }, { value: 'no' }], answer: 'no' },
        ],
    };
    const imps = [
        { id: 'i.mole', q: 'q.where', from: ['o.a'], says: 'he was on the mole', concludes: 'mole' },
        { id: 'i.not_house', q: 'q.where', from: ['o.a', 'o.b'], says: 'not at the house', rules_out: ['house'] },
        { id: 'i.not_watch', q: 'q.fig', from: ['i.mole'], says: 'not the watch', rules_out: ['watch'] },
        { id: 'i.no', q: 'q.text', from: ['o.b'], says: 'no round at two, and nothing was shipped', concludes: 'no', asserts: [{ of: 'watch', attr: 'round', value: 'made', neg: true, time: { at: 't2' } }], denies: 'f.ledger' },
    ];
    const values = (q) => q.possibilities.map((p) => p.value);
    const all = derive(imps, () => true, () => true);
    const got = derivedAssertions(data, all, values);
    const byId = new Map(got.map((x) => [x.id, x]));
    assert.equal(byId.get('hyp:q.where=mole').mark, 'circled');
    assert.equal(byId.get('hyp:q.where=mole@state').value, 'mole');
    assert.equal(byId.get('hyp:q.where=house@state').whole, true, 'ruled out over a stretch: not there throughout');
    assert.ok(byId.get('hyp:q.where=inn').neg, 'the others once one is concluded');
    assert.ok(!byId.has('hyp:q.where=inn@state'), 'crossed out only by the conclusion: no state denied');
    assert.deepEqual(byId.get('hyp:q.where=house@state').derived, { any: ['i.not_house'] });
    assert.equal(byId.get('hyp:q.fig=watch@state').attr, 'identity');
    assert.ok(!byId.has('hyp:q.text=no@state'), 'a free-text answer has no typed form');
    assert.equal(byId.get('i.no!f.ledger').denies, 'f.ledger');
    assert.equal(byId.get('r:i:i.no:0').neg, true);
    assert.ok(!derivedAssertions(data, all, values, { states: false }).some((x) => x.id === 'r:i:i.no:0'));
    // Against the story: nothing true is contradicted, and each lie is.
    const told = assertions(data);
    const clash = (xs) => contradictions(data, [...xs, ...got]).filter((c) => got.includes(c.a) || got.includes(c.b)).map((c) => (got.includes(c.a) ? c.b : c.a).id).sort();
    assert.deepEqual(clash(told.filter((x) => x.truth === true)), []);
    assert.deepEqual(clash(told), ['f.ledger', 'f.rounds', 'f.said', 'f.said', 'f.was_clerk']);
    // Strength: as the weakest premise, by the better of two ways; a likely rule gives likely at most.
    const lv = { 'o.a': 4, 'o.b': 3 };
    const level = (id) => strength(byId.get(id).derived, all, (o) => lv[o] ?? null);
    assert.equal(level('hyp:q.where=mole'), 4);
    assert.equal(level('hyp:q.where=house'), 4, 'ruled out by the weaker rule, and by the conclusion');
    assert.equal(level('i.no!f.ledger'), 3);
    assert.equal(level('hyp:q.fig=watch'), 4);
    assert.deepEqual(supportIds(byId.get('hyp:q.where=house').derived).sort(), ['i.mole', 'i.not_house']);
    assert.equal(strength('i.mole', all.filter((i) => i.id !== 'i.mole'), () => null), null, 'not holding');
    assert.equal(strength('i.mole', all.map((i) => (i.id === 'i.mole' ? { ...i, strength: 'likely' } : i)), () => 4), 3, 'a likely rule over confirmed statements');
    // The assertions carry it: a statement held only as likely gives what is likely, and no more.
    const weak = new Map(derivedAssertions(data, all, values, { level: (o) => lv[o] }).map((x) => [x.id, x]));
    assert.equal(weak.get('i.no!f.ledger').level, 3);
    assert.ok(weak.get('i.no!f.ledger').likely && !weak.get('hyp:q.where=mole').likely);
});

test("the rules nobody writes: an answer's typed form against what one observation comes from", async () => {
    const { tableRules, withTable } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    const { timeOrder } = await import('./world.js');
    setCaseActions({ actions: [{ id: 'force', label: 'forcing', requires: [], effects: [{ of: '$thing', attr: 'condition', value: 'mark' }] }] });
    const times = [{ id: 't1' }, { id: 't2', after: 't1' }, { id: 't3', after: 't2' }, { id: 't4', after: 't3' }];
    const win = { from: 't1', to: 't3' };
    const data = {
        entities: [{ id: 'door', kind: 'object' }, { id: 'inn', kind: 'place' }, { id: 'house', kind: 'place' }, { id: 'ann', kind: 'person' }, { id: 'bob', kind: 'person' }],
        moves: [], joins: {}, times, order: timeOrder(times), accounts: [], narrators: [{ id: 'n' }],
        facts: [
            { id: 'f.unmarked', of: 'door', attr: 'condition', value: 'mark', neg: true, time: { at: 't4' }, para: 1 },
            { id: 'f.fast1', of: 'door', attr: 'door', value: 'locked', time: { at: 't1' }, para: 1 },
            { id: 'f.fast2', of: 'door', attr: 'door', value: 'locked', time: { at: 't2' }, para: 1 },
            { id: 'f.ann_inn', of: 'ann', attr: 'location', value: 'inn', time: win, para: 1 },
            { id: 'f.lie', of: 'bob', attr: 'location', value: 'inn', time: win, para: 1, truth: false },
        ],
        questions: [
            { id: 'q.how', entry: { of: 'door', attr: 'condition', time: { after: 't1', before: 't3' } }, answer: 'with a key', possibilities: [
                { value: 'with a key', action: { of: '?', act: ['unlock'], thing: 'door', time: win } },
                { value: 'by force', action: { of: '?', act: ['force'], thing: 'door', time: win } },
                { value: 'left open', asserts: [{ of: 'door', attr: 'door', value: 'locked', neg: true, time: win }] }] },
            { id: 'q.who', entry: { of: '?', attr: 'action', act: ['take'], item: 'door', where: 'house', time: win }, answer: 'bob', possibilities: [{ value: 'ann' }, { value: 'bob' }] },
        ],
    };
    const obs = [
        { id: 'o.unmarked', q: 'q.how', from: ['f.unmarked'], says: 'the door is not marked' },
        { id: 'o.fast', q: 'q.how', from: [{ any: ['f.fast1', 'f.fast2'] }], says: 'the door was found fast' },
        { id: 'o.ann', q: 'q.who', from: ['f.ann_inn'], says: 'Ann was at the inn' },
        { id: 'o.bob', q: 'q.who', from: ['f.lie'], says: 'Bob says he was at the inn' },
        { id: 'o.solved', q: 'q.who', from: [{ solved: 'q.how' }], says: 'with a key' },
    ];
    const rules = tableRules(data, obs);
    assert.deepEqual(rules.map((r) => [r.from[0], r.rules_out[0]]), [['o.unmarked', 'by force'], ['o.fast', 'left open'], ['o.ann', 'ann']], 'what the act leaves, a typed state, an alibi; never from a lie, never the right answer');
    assert.ok(rules.every((r) => r.table && r.q && r.says));
    const hand = [{ id: 'i.x', q: 'q.who', from: ['o.ann'], says: 'not Ann', rules_out: ['ann'] }];
    assert.deepEqual(withTable(hand, data, obs).map((r) => r.id), ['i.x', 't.unmarked.1', 't.fast.2'], 'a rule written by hand for the same is kept, and not doubled');
    setCaseActions({});
});

test('strength: what follows is as strong as its weakest step, by the best way to it', async () => {
    const { certain, derivedAssertions } = await import('./implications.js');
    const imps = [
        { id: 'i.a', q: 'q', from: ['o.1'], says: 'a', rules_out: ['x'], strength: 'likely' },
        { id: 'i.b', q: 'q', from: ['o.2'], says: 'b', rules_out: ['x'] },
        { id: 'i.c', q: 'q', from: ['i.a'], says: 'c', rules_out: ['y'] },
        { id: 'i.d', q: 'q', from: [{ any: ['i.a', 'o.3'] }], says: 'd', concludes: 'z' },
    ];
    const run = (shown) => { const has = (id) => shown.includes(id); const d = derive(imps, has, () => false); return { d, has }; };
    let { d, has } = run(['o.1']);
    assert.equal(certain('i.a', d, has), false);
    assert.equal(certain('i.c', d, has), false, 'it rests on a likely step');
    assert.equal(certain('i.d', d, has), false, 'the one way that holds is likely');
    ({ d, has } = run(['o.1', 'o.2', 'o.3']));
    assert.equal(certain({ any: ['i.a', 'i.b'] }, d, has), true, 'another way is certain');
    assert.equal(certain('i.d', d, has), true, 'by the other premise');
    const data = { entities: [], questions: [{ id: 'q', entry: {}, answer: 'z', possibilities: [{ value: 'x' }, { value: 'y' }, { value: 'z' }] }] };
    ({ d, has } = run(['o.1']));
    const got = Object.fromEntries(derivedAssertions(data, d, (q) => q.possibilities.map((p) => p.value), { shown: has }).map((x) => [x.pick, !!x.likely]));
    assert.deepEqual(got, { z: true, x: true, y: true });
});

test('suspectGrid: each suspect against what the act needs, from what is shown; a motive is a goal the act brings about', async () => {
    const { suspectGrid } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({ actions: [{ id: 'take_locked', label: 'taking', requires: [{ of: '$agent', place: '$where' }, { of: '$agent', key: '$via' }], effects: [{ of: '$agent', attr: 'carrying', value: '$item' }] }] });
    const data = {
        entities: [{ id: 'a', kind: 'person' }, { id: 'b', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'kitchen', kind: 'place' }, { id: 'bag', kind: 'object' }, { id: 'door', kind: 'object' }],
        times: [{ id: 't1' }, { id: 't2', after: 't1' }, { id: 't3', after: 't2' }],
        accounts: [],
        facts: [
            { id: 'f.a_kitchen', of: 'a', attr: 'location', value: 'kitchen', time: { from: 't1', to: 't3' } },
            { id: 'f.a_room', of: 'a', attr: 'location', value: 'room', time: { at: 't2' } },
            { id: 'f.b_room', of: 'b', attr: 'location', value: 'room', time: { at: 't2' } },
            { id: 'f.b_key', of: 'b', attr: 'carrying', value: 'key', key: 'door', time: { at: 't2' } },
            { id: 'f.b_wants', of: 'b', attr: 'intends', value: 'to have the bag', goal: { of: 'b', attr: 'carrying', value: 'bag' }, time: { from: 't1' } },
        ],
        questions: [{ id: 'q', entry: { of: '?', attr: 'action', act: 'take_locked', item: 'bag', where: 'room', via: 'door', time: { from: 't1', to: 't3' } }, answer: 'b', possibilities: [{ value: 'a' }, { value: 'b' }] }],
    };
    const q = data.questions[0];
    const cells = (shown) => Object.fromEntries(suspectGrid(data, q, ['a', 'b'], shown).map((r) => [r.pick, ['opportunity', 'means', 'motive'].map((k) => r[k].map((c) => `${c.status}:${c.facts}`).join(',')).join('|')]));
    assert.deepEqual(cells([]), { a: '||', b: '||' });                                   // nothing shown, nothing named
    assert.equal(cells(['f.a_room']).a, 'met:f.a_room||');                               // a sighting at the place
    assert.equal(cells(['f.a_room', 'f.a_kitchen']).a, 'against:f.a_kitchen||');         // elsewhere the whole window: against
    assert.equal(cells(['f.b_room', 'f.b_key', 'f.b_wants']).b, 'met:f.b_room|met:f.b_key|met:f.b_wants');
    assert.equal(suspectGrid(data, { ...q, entry: { of: '?', attr: 'action' } }, ['a', 'b'], []), null);   // no typed act: no grid
    // Gain and loss: what the thing made gives a person is a motive; what it revokes that gave another is one against.
    const wills = { ...data, entities: [...data.entities, { id: 'old', kind: 'document' }, { id: 'new', kind: 'document' }], facts: [
        { id: 'f.old', of: 'old', attr: 'condition', value: 'leaves the room to a', gives: [{ to: 'a', what: 'room' }], time: { from: 't1' } },
        { id: 'f.new', of: 'new', attr: 'condition', value: 'revokes the old and leaves all to b', gives: [{ to: 'b', what: 'all', all: true }], revokes: 'old', time: { at: 't3' } },
    ], questions: [{ id: 'q', entry: { of: '?', attr: 'action', act: 'make', item: 'new', time: { before: 't3' } }, possibilities: [{ value: 'a' }, { value: 'b' }] }] };
    const motive = (shown) => Object.fromEntries(suspectGrid(wills, wills.questions[0], ['a', 'b'], shown, (id) => id.toUpperCase()).map((r) => [r.pick, r.motive.map((c) => `${c.status}:${c.says}:${c.facts}`).join(',')]));
    assert.deepEqual(motive(['f.old']), { a: '', b: '' });                                // the old will alone says nothing of the new
    assert.deepEqual(motive(['f.new']), { a: '', b: 'met:gains all:f.new' });
    assert.deepEqual(motive(['f.old', 'f.new']), { a: 'against:loses ROOM:f.old,f.new', b: 'met:gains all:f.new' });
    // A tie: for a person the act helps, or against one it harms, is a motive; the other way about is one against.
    const ties = { ...data, facts: [{ id: 'f.a_for', of: 'a', attr: 'role', value: 'to marry b', tie: { to: 'b', kind: 'for' }, time: { from: 't1' } }], questions: [{ id: 'q', entry: { of: '?', attr: 'action', time: { at: 't2' } }, possibilities: [{ value: 'a', action: { of: 'a', act: 'make', item: 'bag', helps: 'b' } }, { value: 'b' }] }] };
    const tied = (action) => suspectGrid({ ...ties, questions: [{ ...ties.questions[0], possibilities: [{ value: 'a', action }, { value: 'b' }] }] }, { ...ties.questions[0], possibilities: [{ value: 'a', action }, { value: 'b' }] }, ['a', 'b'], ['f.a_for'], (id) => id.toUpperCase()).find((r) => r.pick === 'a').motive.map((c) => `${c.status}:${c.says}`).join();
    assert.equal(tied({ of: 'a', act: 'make', item: 'bag', helps: 'b' }), 'met:for B, whom it helps');
    assert.equal(tied({ of: 'a', act: 'make', item: 'bag', harms: 'b' }), 'against:for B, whom it harms');
    // A threat removed: the thing threatens whoever another question's answer is, and the act removes it.
    const fire = { ...data, facts: [{ id: 'f.audit', of: 'b', attr: 'intends', value: 'to read the bag', threat: { to: { answer: 'q0' }, by: 'bag' }, time: { from: 't1' } }], questions: [{ id: 'q', entry: { of: '?', attr: 'action', act: 'make', item: 'door', removes: { thing: 'bag', if: { q: 'q1', pick: 'yes' } }, time: { at: 't2' } }, possibilities: [{ value: 'a' }, { value: 'b' }] }] };
    const threat = (solved) => suspectGrid(fire, fire.questions[0], ['a', 'b'], ['f.audit'], (id) => id.toUpperCase(), { solved }).find((r) => r.pick === 'a').motive.map((c) => `${c.status}:${c.says}`).join();
    assert.equal(threat({}), '');
    assert.equal(threat({ q0: 'a' }), '');                                               // not until the act is known to remove it
    assert.equal(threat({ q0: 'a', q1: 'yes' }), 'met:threatened by BAG, which it would remove');
    assert.equal(threat({ q0: 'b', q1: 'yes' }), '');
    // When it could have been done: nobody but b at the far side of the room's one door for t1..t2, and b not in the room
    // then, leaves t3; a, elsewhere at t3, is against; b, away from the kitchen at t3, has the chance.
    const { deedTimesOf } = await import('./implications.js');
    const watch = { ...data, entities: [...data.entities, { id: 'hall', kind: 'place' }], joins: { door: ['room', 'hall'] }, facts: [
        { id: 'f.nobody', of: '*', every: 'person', but: ['b'], attr: 'location', value: 'hall', neg: true, time: { from: 't1', to: 't2' } },
        { id: 'f.b_not', of: 'b', attr: 'location', value: 'room', neg: true, time: { from: 't1', to: 't2' } },
        { id: 'f.a_k3', of: 'a', attr: 'location', value: 'kitchen', time: { from: 't2', to: 't3' } },
        { id: 'f.b_out', of: 'b', attr: 'location', value: 'kitchen', neg: true, time: { at: 't3' } },
    ], questions: [{ id: 'q', entry: { of: '?', attr: 'action', act: 'take', item: 'bag', where: 'room', time: { from: 't1', to: 't3' } }, possibilities: [{ value: 'a' }, { value: 'b' }] }] };
    const wq = watch.questions[0], allShown = watch.facts.map((f) => f.id);
    assert.equal(deedTimesOf(watch, wq, ['a', 'b'], ['f.nobody']), null);                 // the one excepted is not accounted for
    assert.deepEqual(deedTimesOf(watch, wq, ['a', 'b'], allShown).left, [{ from: 't3', to: 't3', after: 't2' }]);
    const opp = Object.fromEntries(suspectGrid(watch, wq, ['a', 'b'], allShown).map((r) => [r.pick, r.opportunity.map((c) => `${c.status}:${c.facts}`).join()]));
    assert.deepEqual(opp, { a: 'against:f.a_k3', b: 'met:f.b_out' });
    setCaseActions({});
});

test('a rule with `unless` holds until what defeats it is shown or solved', () => {
    const rules = [{ id: 'r', q: 'q', from: ['o.a'], unless: [{ solved: 'q.k' }, 'o.b'], says: 'x', rules_out: ['v'] }];
    const got = (shown, solved) => derive(rules, (id) => shown.includes(id), (q) => solved.includes(q)).map((i) => i.id);
    assert.deepEqual(got(['o.a'], []), ['r']);
    assert.deepEqual(got(['o.a'], ['q.k']), [], 'the other question answered');
    assert.deepEqual(got(['o.a', 'o.b'], []), [], 'the entry shown');
});

test('a place with two doors is closed only while both are', async () => {
    const { deedTimes } = await import('./implications.js');
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const data = {
        times: [t('t1'), t('t2', 't1'), t('t3', 't2'), t('t4', 't3')], joins: { d1: ['room', 'hall'], d2: ['room', 'yard'] },
        entities: [{ id: 'a', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'hall', kind: 'place' }, { id: 'yard', kind: 'place' }, { id: 'd1', kind: 'object' }, { id: 'd2', kind: 'object' }, { id: 'thing', kind: 'object' }],
        facts: [{ id: 'f1', of: 'd1', attr: 'door', value: 'shut', time: { from: 't1', to: 't4' }, para: 1, quote: 'x' }, { id: 'f2', of: 'd2', attr: 'door', value: 'shut', time: { from: 't1', to: 't2' }, para: 1, quote: 'x' }],
        accounts: [], questions: [], narrators: [],
    };
    const act = { id: 'x', of: 'a', attr: 'action', act: 'take', item: 'thing', where: 'room', time: { from: 't1', to: 't4' } };
    assert.equal(deedTimes(data, act, ['f1']), null, 'one door watched closes nothing');
    const dt = deedTimes(data, act, ['f1', 'f2']);
    assert.deepEqual(dt.closed.map((k) => [k.from, k.to]), [['t1', 't2']]);
    assert.deepEqual(dt.left.map((l) => [l.from, l.to, l.after]), [['t3', 't4', 't2']]);
});

test('a want the deed undoes is a motive against', async () => {
    const { suspectGrid } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({ actions: [{ id: 'spoil', label: 'spoiling', requires: [], effects: [{ of: '$thing', attr: 'condition', value: 'off the bench' }] }] });
    const want = (id, of, goal) => ({ id, of, attr: 'says', value: 'wants', goal, time: { at: 't1' }, para: 1, quote: 'x' });
    const data = {
        times: [{ id: 't1' }, { id: 't2', after: 't1' }], entities: [{ id: 'a', kind: 'person' }, { id: 'b', kind: 'person' }, { id: 'm', kind: 'object' }],
        facts: [want('fa', 'a', { of: 'm', attr: 'condition', value: 'off the bench' }), want('fb', 'b', { of: 'm', attr: 'condition', value: 'the winner', needs: [{ of: 'm', attr: 'condition', value: 'off the bench', neg: true }] })],
        accounts: [], narrators: [],
        questions: [{ id: 'q', entry: { of: '?', attr: 'action', act: 'spoil', thing: 'm', time: { at: 't2' } }, possibilities: [{ value: 'a' }, { value: 'b' }], answer: 'a' }],
    };
    const rows = suspectGrid(data, data.questions[0], ['a', 'b'], ['fa', 'fb']);
    assert.deepEqual(rows.map((r) => [r.pick, r.motive.map((c) => c.status)]), [['a', ['met']], ['b', ['against']]]);
    setCaseActions({});
});

test('a room closed to a person on every way in rules every person out; "everyone but these was elsewhere" closes the list', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'b', kind: 'person' }, { id: 'pet', kind: 'animal' }, { id: 'room', kind: 'place' }, { id: 'out', kind: 'place' }, { id: 'hall', kind: 'place' }, { id: 'door', kind: 'object' }, { id: 'vent', kind: 'object' }, { id: 'thing', kind: 'object' }],
        questions: [{ id: 'q', label: 'Who?', entry: { of: '?', attr: 'action', act: 'take', item: 'thing', where: 'room', time: { from: 't1', to: 't2' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'a' }, { value: 'b' }, { value: 'pet' }], answer: 'pet' }],
    };
    const f = (id, x) => ({ id, time: { at: 't1' }, para: 1, quote: 'x', ...x }), o = (id, from) => ({ id, q: 'q', from: [from], says: id });
    // The room: a door and a vent, each closed to a person.
    const room = { sealed: { place: 'room' }, openings: { door: { kind: 'door', sides: ['room', 'out'] }, vent: { kind: 'vent', sides: ['room', 'out'] } } };
    const closed = [f('f.door', { of: 'door', attr: 'closed_to', value: 'small' }), f('f.vent', { of: 'vent', attr: 'closed_to', value: 'person' }), f('f.vent_open', { of: 'vent', attr: 'passes', value: 'small' })];
    const sealed = (facts, obs) => tableRules({ ...base, facts, room }, obs).filter((r) => r.id.startsWith('t.sealed'));
    assert.deepEqual(sealed(closed, [o('o.door', 'f.door'), o('o.vent', 'f.vent')]).map((r) => [r.from, r.rules_out, r.strength]), [[['o.door', 'o.vent'], ['a', 'b'], undefined]]);
    assert.deepEqual(sealed(closed, [o('o.door', 'f.door')]), [], 'every way in must be what an observation comes from');
    assert.deepEqual(sealed(closed.slice(0, 1).concat(closed[2]), [o('o.door', 'f.door')]), [], 'a way not said to be closed to a person leaves the room open');
    // Everyone but a and b was in the hall through the whole window: nobody else was in the room.
    {
        const pet = { ...base, questions: [{ ...base.questions[0], possibilities: base.questions[0].possibilities.slice(0, 3), answer: 'a' }] };
        const else_ = (time) => tableRules({ ...pet, facts: [f('f.all', { of: '*', every: 'person', but: ['a', 'b', 'n'], attr: 'location', value: 'hall', time })] }, [o('o.all', 'f.all')]).filter((r) => r.id.startsWith('t.closed'));
        assert.deepEqual(else_({ from: 't1', to: 't2' }).map((r) => [r.rules_out, r.strength]), [[['something else'], 'likely']]);
        assert.deepEqual(else_({ at: 't1' }), [], 'only through the whole window');
    }
});

test('the key in one hand throughout rules the others out as likely; a key lent, or a key that is only a phrase, does not', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'b', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'door', kind: 'object' }, { id: 'key', kind: 'object' }, { id: 'thing', kind: 'object' }],
        questions: [{ id: 'q', label: 'Who?', entry: { of: '?', attr: 'action', act: 'take_locked', item: 'thing', where: 'room', via: 'door', time: { from: 't1', to: 't2' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'a' }, { value: 'b' }], answer: 'a' }],
    };
    const f = (id, x) => ({ id, para: 1, quote: 'x', ...x }), obs = [{ id: 'o.key', q: 'q', from: ['f.key'], says: 'o.key' }];
    const held = (facts) => tableRules({ ...base, facts }, obs).filter((r) => r.id.startsWith('t.held')).map((r) => [r.rules_out, r.strength]);
    const has = f('f.key', { of: 'a', attr: 'carrying', value: 'key', key: 'door', time: { from: 't1', to: 't2' } });
    assert.deepEqual(held([has]), [[['something else', 'b'], 'likely']]);
    assert.deepEqual(held([{ ...has, time: { at: 't1' } }]), [], 'only through the whole window');
    assert.deepEqual(held([has, f('f.lent', { of: 'b', attr: 'carrying', value: 'key', key: 'door', time: { at: 't2' } })]), [], 'somebody else had it too');
    assert.deepEqual(held([{ ...has, value: 'a key of the door' }]), [], 'a key that is no thing may be one of several');
});

test('a key borrowed and put back: an answer elsewhere while it was put back is ruled out as likely, and nobody else at its place closes the list', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const f = (id, x) => ({ id, para: 1, quote: 'x', ...x }), o = (id, ...from) => ({ id, q: 'q', from, says: id });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1'), t('t3', 't2'), t('t4', 't3')], joins: {}, moves: [], narrators: [{ id: 'n' }],
        accounts: [{ id: 'acct.w', origin: 'w', how: 'saw', facts: ['f.none'] }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'b', kind: 'person' }, { id: 'w', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'lodge', kind: 'place' }, { id: 'inn', kind: 'place' }, { id: 'door', kind: 'object' }, { id: 'key', kind: 'object' }, { id: 'thing', kind: 'object' }],
        questions: [{ id: 'q', label: 'Who?', entry: { of: '?', attr: 'action', act: 'take_locked', item: 'thing', where: 'room', via: 'door', time: { from: 't0', to: 't4' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'a' }, { value: 'b' }], answer: 'a' }],
    };
    const key = (id, at, neg) => f(id, { of: 'key', attr: 'location', value: 'lodge', key: 'door', ...(neg ? { neg: true } : {}), time: { at } });
    const there = key('f.there', 't1'), gone = key('f.gone', 't2', true), back = key('f.back', 't3');
    const inn = f('f.inn', { of: 'b', attr: 'location', value: 'inn', time: { from: 't2', to: 't4' } });
    const none = f('f.none', { of: '*', every: 'person', but: ['a', 'b', 'w'], attr: 'location', value: 'lodge', neg: true, time: { from: 't1', to: 't2' } });
    const obs = [o('o.keys', 'f.there', 'f.gone', 'f.back'), o('o.inn', 'f.inn'), o('o.none', 'f.none')];
    const got = (facts) => tableRules({ ...base, facts }, obs).filter((r) => /borrowed/.test(r.id)).map((r) => [r.id, r.rules_out, r.strength]);
    assert.deepEqual(got([there, gone, back, inn, none]), [['t.borrowed.2', ['b'], 'likely'], ['t.closed.q.borrowed', ['something else'], 'likely']]);
    assert.deepEqual(got([there, gone, back, { ...inn, time: { from: 't3', to: 't4' } }]), [], 'elsewhere for part of the stretch only');
    assert.deepEqual(got([there, back, inn, none]), [], 'a key never seen gone was not borrowed');
    assert.deepEqual(got([there, gone, back, { ...none, but: ['a', 'b', 'w', 'n', 'x'] }]), [], 'one it excepts is no answer, narrator or teller');
    assert.deepEqual(got([gone, back, none]), [], 'when it was taken is not known: the list stays open');
});

test('a state seen is the answer that says it: certain through the whole stretch, likely for part of it', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'yard', kind: 'place' }, { id: 'shed', kind: 'place', within: 'yard' }, { id: 'room', kind: 'place' }, { id: 'box', kind: 'object' }],
        questions: [{ id: 'q', label: 'Where?', possibilities: [{ value: 'something else', via: 'always' }, { value: 'in the yard', asserts: [{ of: 'box', attr: 'location', value: 'yard', time: { from: 't0', to: 't2' } }] }, { value: 'in the room', asserts: [{ of: 'box', attr: 'location', value: 'room', time: { from: 't0', to: 't2' } }] }], answer: 'in the yard' }],
    };
    const seen = (value, time, x = {}) => [{ id: 'f.seen', para: 1, quote: 'x', of: 'box', attr: 'location', value, time, ...x }];
    const so = (facts) => tableRules({ ...base, facts }, [{ id: 'o.seen', q: 'q', from: ['f.seen'], says: 'seen' }]).filter((r) => r.id.startsWith('t.so')).map((r) => [r.concludes, r.strength ?? 'certain']);
    assert.deepEqual(so(seen('yard', { from: 't0', to: 't2' })), [['in the yard', 'certain']]);
    assert.deepEqual(so(seen('shed', { from: 't1', to: 't2' })), [['in the yard', 'likely']], 'a place within it, for part of the stretch');
    assert.deepEqual(so(seen('room', { from: 't0', to: 't2' })), [], 'another place concludes nothing');
    assert.deepEqual(so(seen('yard', { from: 't0', to: 't2' }, { truth: false })), [], 'a false statement concludes nothing');
});

test('which way in: a way closed to a person through the window is ruled out, and the ways named close the list', async () => {
    const { tableRules } = await import('./implications.js');
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'door', kind: 'object' }, { id: 'window', kind: 'object' }],
        questions: [{ id: 'q', label: 'How?', entry: { of: '?', attr: 'action', into: 'room', time: { from: 't0', to: 't2' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'by the door', way: 'door' }, { value: 'by the window', way: 'window' }], answer: 'by the door' }],
    };
    const f = (id, x) => ({ id, para: 1, quote: 'x', ...x }), obs = [{ id: 'o.bars', q: 'q', from: ['f.bars'], says: 'bars' }, { id: 'o.two', q: 'q', from: ['f.two'], says: 'two' }];
    const bars = f('f.bars', { of: 'window', attr: 'closed_to', value: 'person', time: { from: 't0', to: 't2' } }), two = f('f.two', { of: 'room', attr: 'ways_in', value: ['door', 'window'] });
    const got = (facts) => tableRules({ ...base, facts }, obs).filter((r) => /^t\.way|\.ways$/.test(r.id)).map((r) => [r.id, r.rules_out]);
    assert.deepEqual(got([bars, two]), [['t.way.2', ['by the window']], ['t.closed.q.ways', ['something else']]]);
    assert.deepEqual(got([{ ...bars, time: { at: 't2' } }]), [], 'closed at one moment only');
    assert.deepEqual(got([{ ...two, value: ['door', 'window', 'chimney'] }]), [], 'a way that is no answer leaves the list open');
});

test('an unforced lock, a thing brought and found, and a question that waits on a statement judged', async () => {
    const { tableRules } = await import('./implications.js');
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const f = (id, x) => ({ id, para: 1, quote: 'x', ...x }), o = (id, q, ...from) => ({ id, q, from, says: id });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1')], joins: {}, moves: [], narrators: [{ id: 'n' }],
        accounts: [{ id: 'acct.a', origin: 'a', how: 'saw', facts: ['f.claim'] }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'yard', kind: 'place' }, { id: 'shed', kind: 'place', within: 'yard' }, { id: 'door', kind: 'object' }, { id: 'window', kind: 'object' }, { id: 'box', kind: 'object' }, { id: 'sack', kind: 'object' }],
    };
    // The lock: "by the door, with a key" leaves "the door, forced" open until the lock is seen whole.
    const how = { id: 'q', label: 'How?', entry: { of: '?', attr: 'action', into: 'room', time: { from: 't0', to: 't1' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'by the door, with a key', way: 'door', key: true }, { value: 'by the window', way: 'window' }], answer: 'by the door, with a key' };
    const two = f('f.two', { of: 'room', attr: 'ways_in', value: ['door', 'window'] }), whole = f('f.whole', { of: 'door', attr: 'lock', value: 'forced', neg: true, time: { at: 't1' } });
    const closed = (facts) => tableRules({ ...base, questions: [how], facts }, [o('o.two', 'q', 'f.two'), o('o.whole', 'q', 'f.whole')]).filter((r) => r.id === 't.closed.q.ways').map((r) => r.from);
    assert.deepEqual(closed([two]), [], 'the ways named, and the lock not looked at');
    assert.deepEqual(closed([two, whole]), [['o.two', 'o.whole']]);
    // Brought and found: one unnamed thing brought to the place, one named thing found in it.
    const where = { id: 'q', label: 'Where?', possibilities: [{ value: 'something else', via: 'always' }, { value: 'in the shed', asserts: [{ of: 'box', attr: 'location', value: 'shed', time: { from: 't0', to: 't2' } }] }], answer: 'in the shed' };
    const came = f('f.came', { of: 'a', attr: 'location', value: 'yard', time: { at: 't0' } }), heavy = f('f.heavy', { of: 'a', attr: 'carrying', value: 'something heavy', unnamed: true, time: { at: 't0' } });
    const seen = f('f.seen', { of: 'box', attr: 'location', value: 'shed', time: { from: 't1', to: 't2' } });
    const obs = [o('o.came', 'q', 'f.came', 'f.heavy'), o('o.seen', 'q', 'f.seen'), o('o.sack', 'q', 'f.sack')];
    const brought = (facts) => tableRules({ ...base, questions: [where], facts }, obs).filter((r) => r.id.startsWith('t.brought')).map((r) => [r.from, r.concludes, r.strength ?? 'certain', r.asserts[0].value]);
    assert.deepEqual(brought([came, heavy, seen]), [[['o.came', 'o.seen'], 'in the shed', 'certain', 'yard']]);
    assert.deepEqual(brought([came, heavy, seen, f('f.sack', { of: 'sack', attr: 'location', value: 'yard', time: { at: 't1' } })]), [], 'two things found there: which was brought is not known');
    assert.deepEqual(brought([came, heavy, seen, f('f.more', { of: 'a', attr: 'carrying', value: 'a bundle', unnamed: true, time: { at: 't0' } })]), [], 'two things brought');
    assert.deepEqual(brought([came, { ...heavy, unnamed: undefined }, seen]), [], 'a thing that is named is no unnamed thing');
    // A question of whether a statement is so waits on the statement disbelieved.
    const so = { id: 'q', label: 'Was it so?', entry: { of: 'box', attr: 'condition', claim: 'f.claim', time: { from: 't0', to: 't2' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'in the room', asserts: [{ of: 'box', attr: 'location', value: 'room', time: { from: 't0', to: 't2' } }] }, { value: 'not in the room', asserts: [{ of: 'box', attr: 'location', value: 'room', neg: true, time: { from: 't0', to: 't2' } }] }], answer: 'not in the room' };
    const facts = [f('f.tells', { of: 'a', attr: 'tells', value: 'acct.a', to: 'n', time: { at: 't2' } }), f('f.claim', { of: 'box', attr: 'location', value: 'room', time: { from: 't0', to: 't2' }, truth: false }), { ...seen, time: { from: 't0', to: 't2' } }];
    const waits = (observations) => tableRules({ ...base, questions: [so], facts }, observations).map((r) => r.from);
    assert.ok(waits([o('o.seen', 'q', 'f.seen')]).every((from) => from.join() === 'o.seen'), 'no observation of the statement: nothing waits');
    assert.ok(waits([o('o.seen', 'q', 'f.seen'), o('o.claim', 'q', { doubted: 'f.tells' })]).every((from) => from.includes('o.claim')));
});

test('a deed seen done concludes its doer; "everyone but these" rules out an answer it does not except', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1'), t('t3', 't2')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'b', kind: 'person' }, { id: 'c', kind: 'person' }, { id: 'staff', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'hall', kind: 'place' }, { id: 'thing', kind: 'object' }, { id: 'other', kind: 'object' }],
        questions: [{ id: 'q', label: 'Who?', entry: { of: '?', attr: 'action', act: 'take', item: 'thing', where: 'room', time: { from: 't1', to: 't2' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'a' }, { value: 'b' }, { value: 'c' }], answer: 'a' }],
    };
    const f = (id, x) => ({ id, time: { at: 't1' }, para: 1, quote: 'x', ...x }), obs = [{ id: 'o.seen', q: 'q', from: ['f.seen'], says: 'seen' }];
    const done = (x) => tableRules({ ...base, facts: [f('f.seen', { of: 'a', attr: 'action', act: 'take', item: 'thing', where: 'room', value: 'takes it', ...x })] }, obs).filter((r) => r.id.startsWith('t.done')).map((r) => [r.from, r.concludes, r.strength ?? 'certain']);
    assert.deepEqual(done({}), [[['o.seen'], 'a', 'certain']]);
    assert.deepEqual(done({ item: 'other' }), [], 'another thing taken is another deed');
    assert.deepEqual(done({ where: 'hall' }), [], 'at another place');
    assert.deepEqual(done({ time: { at: 't3' } }), [], 'outside the window');
    assert.deepEqual(done({ act: 'strike' }), [], 'another act');
    assert.deepEqual(done({ of: 'b' }), [], 'only the right answer is concluded');
    const away = (x) => tableRules({ ...base, facts: [f('f.seen', { of: '*', every: 'person', but: ['a', 'n', 'staff'], attr: 'location', value: 'room', neg: true, time: { from: 't1', to: 't2' }, ...x })] }, obs).filter((r) => r.id.startsWith('t.away')).map((r) => [r.rules_out, r.strength]);
    assert.deepEqual(away({}), [[['b', 'c'], 'likely']], 'one it excepts need be no answer');
    assert.deepEqual(away({ but: ['a', 'b', 'c'] }), [], 'no answer is kept away');
    assert.deepEqual(away({ time: { at: 't1' } }), [], 'only through the whole window');
});

test('when a deed was done: the deed seen within a stretch concludes it; things as they stood before, seen later, rule a stretch out', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1'), t('t3', 't2')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'room', kind: 'place' }, { id: 'tin', kind: 'place', within: 'room' }, { id: 'thing', kind: 'object' }],
        questions: [{ id: 'q', label: 'When?', entry: { of: '?', attr: 'action', act: 'take', item: 'thing', where: 'room', before: { of: 'thing', attr: 'location', value: 'tin' }, time: { from: 't0', to: 't3' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'early', span: { from: 't0', to: 't1' } }, { value: 'middle', span: { from: 't1', to: 't2' } }, { value: 'late', span: { from: 't2', to: 't3' } }], answer: 'middle' }],
    };
    const f = (id, x) => ({ id, para: 1, quote: 'x', ...x }), obs = [{ id: 'o.seen', q: 'q', from: ['f.seen'], says: 'seen' }];
    const got = (x) => tableRules({ ...base, facts: [f('f.seen', x)] }, obs).filter((r) => /^t\.(then|notyet)/.test(r.id)).map((r) => [r.concludes ?? null, r.rules_out]);
    const deed = { of: 'a', attr: 'action', act: 'take', item: 'thing', where: 'room', value: 'takes it' };
    assert.deepEqual(got({ ...deed, time: { from: 't1', to: 't2' } }), [['middle', []]]);
    assert.deepEqual(got({ ...deed, time: { from: 't2', to: 't3' } }), [], 'seen in another stretch, it concludes nothing (only the right answer is concluded)');
    const there = { of: 'thing', attr: 'location', value: 'tin' };
    assert.deepEqual(got({ ...there, time: { at: 't1' } }), [[null, ['early']]], 'still there at the end of a stretch: not done in it');
    assert.deepEqual(got({ ...there, time: { at: 't0' } }), [], 'still there at its start says nothing of it');
    assert.deepEqual(got({ ...there, neg: true, time: { at: 't1' } }), []);
});

test('when a deed was done: what it was taken from stood elsewhere through a stretch, or everyone but a few was kept away, rules the stretch out', async () => {
    const { tableRules } = await import('./implications.js');
    const { setCaseActions } = await import('./actions.js');
    setCaseActions({});
    const t = (id, after) => ({ id, ...(after ? { after } : {}) });
    const base = {
        times: [t('t0'), t('t1', 't0'), t('t2', 't1'), t('t3', 't2')], joins: {}, moves: [], accounts: [], narrators: [{ id: 'n' }],
        entities: [{ id: 'n', kind: 'person' }, { id: 'a', kind: 'person' }, { id: 'house', kind: 'place' }, { id: 'room', kind: 'place', within: 'house' }, { id: 'desk', kind: 'place', within: 'room' }, { id: 'other', kind: 'place', within: 'house' }, { id: 'tin', kind: 'object' }, { id: 'thing', kind: 'object' }],
        questions: [{ id: 'q', label: 'When?', entry: { of: '?', attr: 'action', act: 'take', item: 'thing', where: 'room', before: { of: 'thing', attr: 'location', value: 'tin' }, time: { from: 't0', to: 't3' } }, possibilities: [{ value: 'something else', via: 'always' }, { value: 'early', span: { from: 't0', to: 't1' } }, { value: 'middle', span: { from: 't1', to: 't2' } }, { value: 'late', span: { from: 't2', to: 't3' } }], answer: 'middle' }],
    };
    const f = (id, x) => ({ id, para: 1, quote: 'x', ...x }), obs = [{ id: 'o.seen', q: 'q', from: ['f.seen'], says: 'seen' }];
    const got = (x) => tableRules({ ...base, facts: [f('f.seen', x)] }, obs).filter((r) => /^t\.(moved|kept)/.test(r.id)).map((r) => [r.id.split('.')[1], r.rules_out, r.strength ?? 'certain']);
    const tin = { of: 'tin', attr: 'location' };
    assert.deepEqual(got({ ...tin, value: 'other', time: { from: 't2', to: 't3' } }), [['moved', ['late'], 'certain']]);
    assert.deepEqual(got({ ...tin, value: 'other', time: { from: 't0', to: 't3' } }), [['moved', ['early'], 'certain'], ['moved', ['late'], 'certain']], 'never the right answer');
    assert.deepEqual(got({ ...tin, value: 'desk', time: { from: 't2', to: 't3' } }), [], 'a place within the deed\'s place is still there');
    assert.deepEqual(got({ ...tin, value: 'other', time: { at: 't2' } }), [], 'at one moment only says nothing of the whole stretch');
    const all = { of: '*', every: 'person', but: ['a'], attr: 'location', neg: true };
    assert.deepEqual(got({ ...all, value: 'room', time: { from: 't0', to: 't1' } }), [['kept', ['early'], 'likely']]);
    assert.deepEqual(got({ ...all, value: 'house', time: { from: 't0', to: 't1' } }), [['kept', ['early'], 'likely']], 'kept from the place that holds it');
    assert.deepEqual(got({ ...all, value: 'other', time: { from: 't0', to: 't1' } }), []);
    assert.deepEqual(got({ ...all, value: 'desk', time: { from: 't0', to: 't1' } }), [], 'kept from a part of the place only');
});
