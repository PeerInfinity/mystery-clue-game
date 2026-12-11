import test from 'node:test';
import assert from 'node:assert/strict';
import { presentEntries, loopActions, presentErrors, typedVisits, visitWindows, walkId, metId, WALK_ACCOUNT } from './present.js';
import { timeOrder } from './world.js';

const header = {
    narrators: [{ id: 'ann' }],
    delivery: { day: 3, unit: 'hour', clock: ['t0', 't1', 't2', 't3'] },
    files: [
        { id: 'inn', delivered: 2, visit: { label: 'Ask at the inn', cost: 1, act: { at: 'inn_place', with: ['host'] } } },
        { id: 'far', delivered: 2, visit: { label: 'Walk to the mill', cost: 2, act: { at: 'mill' } } },
        { id: 'plain', delivered: 2, visit: { label: 'A visit that says nothing of itself', cost: 1 } },
        { id: 'letter' },
    ],
};

test('a typed visit gives an entry for every unit it could begin at, and one for each person met', () => {
    const { facts, accounts } = presentEntries(header);
    assert.deepEqual(typedVisits(header).map((v) => v.file), ['inn', 'far']);
    // The inn (one unit) can begin at 0, 1, 2; the mill (two) at 0, 1.
    assert.deepEqual(facts.filter((f) => f.present.kind === 'walk').map((f) => f.id), [walkId('inn', 0), walkId('inn', 1), walkId('inn', 2), walkId('far', 0), walkId('far', 1)]);
    const far1 = facts.find((f) => f.id === walkId('far', 1));
    assert.deepEqual({ of: far1.of, attr: far1.attr, value: far1.value, time: far1.time, para: far1.para }, { of: 'ann', attr: 'location', value: 'mill', time: { from: 't1', to: 't3' }, para: 2 });
    const met = facts.find((f) => f.id === metId('inn', 'host', 2));
    assert.deepEqual({ of: met.of, value: met.value, time: met.time, kind: met.present.kind }, { of: 'host', value: 'inn_place', time: { from: 't2', to: 't3' }, kind: 'met' });
    // One account, the goer's own eyes, with every entry.
    assert.equal(accounts.length, 1);
    assert.deepEqual({ id: accounts[0].id, origin: accounts[0].origin, how: accounts[0].how }, { id: WALK_ACCOUNT, origin: 'ann', how: 'saw' });
    assert.deepEqual(accounts[0].facts, facts.map((f) => f.id));
});

test('a case with no clock, or no visit that says what it is, has no entries of the present', () => {
    assert.deepEqual(presentEntries({ ...header, delivery: { day: 3 } }), { facts: [], accounts: [] });
    assert.deepEqual(presentEntries({ ...header, files: header.files.slice(2) }), { facts: [], accounts: [] });
});

test('the units a loop\'s visits began at follow from their order and what each takes', () => {
    const cost = (id) => ({ inn: 1, far: 2 })[id];
    assert.deepEqual(loopActions(['inn', 'far'], cost), [{ visit: 'inn', at: 0 }, { visit: 'far', at: 1 }]);
    assert.deepEqual(loopActions(['far', 'inn'], cost), [{ visit: 'far', at: 0 }, { visit: 'inn', at: 2 }]);
    assert.deepEqual(loopActions([], cost), []);
});

test('the validator\'s messages', () => {
    const entities = new Map([['ann', { kind: 'person' }], ['host', { kind: 'person' }], ['inn_place', { kind: 'place' }], ['mill', { kind: 'place' }]]);
    const times = [{ id: 't0' }, { id: 't1', after: 't0' }, { id: 't2', after: 't1' }, { id: 't3', after: 't2' }];
    const timeById = new Map(times.map((t) => [t.id, t])), { lt } = timeOrder(times);
    assert.deepEqual(presentErrors(header, entities, timeById, lt), []);
    const bad = (h) => presentErrors(h, entities, timeById, lt).join(' | ');
    assert.match(bad({ ...header, delivery: { day: 3, clock: ['t0', 't1', 't2'] } }), /3 times for a day of 3/);
    assert.match(bad({ ...header, delivery: { day: 3, clock: ['t0', 't2', 't1', 't3'] } }), /t1 is not after t2/);
    assert.match(bad({ ...header, delivery: { day: 3 } }), /names no `delivery.clock`/);
    assert.match(bad({ ...header, files: [{ id: 'x', visit: { act: { at: 'host' } } }] }), /host is no place/);
    assert.match(bad({ ...header, files: [...header.files, { id: 'y', visit: { act: { at: 'mill', with: ['host'] } } }] }), /host is found at mill and, by visit inn at hours that can meet, at inn_place/);
});

test('a window: when a visit can begin, from its own times or from a fact\'s', () => {
    const facts = [{ id: 'f.host_in', of: 'host', attr: 'location', value: 'inn_place', time: { from: 't1', to: 't3' } }];
    const h = { ...header, files: [
        { id: 'inn', delivered: 2, visit: { cost: 1, act: { at: 'inn_place', with: ['host'] }, window: { fact: 'f.host_in' } } },
        { id: 'early', delivered: 2, visit: { cost: 1, act: { at: 'mill', with: ['host'] }, window: { to: 't1' } } },
        { id: 'free', delivered: 2, visit: { cost: 1 } },
    ] };
    const w = visitWindows(h, facts);
    assert.deepEqual([w.get('inn'), w.get('early'), w.get('free')], [{ from: 1, to: 3, fact: 'f.host_in' }, { from: 0, to: 1, fact: null }, { from: 0, to: 3, fact: null }]);
    // Entries only for the units inside the window.
    assert.deepEqual(presentEntries(h, facts).facts.filter((f) => f.present.kind === 'walk').map((f) => f.id), [walkId('inn', 1), walkId('inn', 2), walkId('early', 0)]);
    // Going early waits: the inn, gone to first, begins at 1.
    assert.deepEqual(loopActions(['inn', 'free'], () => 1, (id) => w.get(id).from), [{ visit: 'inn', at: 1 }, { visit: 'free', at: 2 }]);
    // The host is at the mill before t1 and at the inn from t1: the hours cannot meet, so nothing is wrong.
    const entities = new Map([['ann', { kind: 'person' }], ['host', { kind: 'person' }], ['inn_place', { kind: 'place' }], ['mill', { kind: 'place' }]]);
    const times = [{ id: 't0' }, { id: 't1', after: 't0' }, { id: 't2', after: 't1' }, { id: 't3', after: 't2' }];
    assert.deepEqual(presentErrors(h, entities, new Map(times.map((t) => [t.id, t])), timeOrder(times).lt, facts), []);
    const bad = presentErrors({ ...h, files: [{ id: 'x', visit: { cost: 2, window: { from: 't2', to: 'tx' } } }] }, entities, new Map(times.map((t) => [t.id, t])), timeOrder(times).lt, facts).join(' | ');
    assert.match(bad, /tx is no time of the clock/);
    assert.match(bad, /leaves no unit it can begin at/);
    // A fact "at the visit" must be of a visit's paper.
    const at = (para) => presentErrors(h, entities, new Map(times.map((t) => [t.id, t])), timeOrder(times).lt, [...facts, { id: 'f.said', at_visit: true, para }]).join(' | ');
    assert.equal(at('inn:1'), '');
    assert.match(at(2), /f.said: at_visit, and its paragraph \(2\) is of no visit's paper/);
});

test('regions: a visit is in the region of its place, or of a place that one lies within, or the one it names', async () => {
    const { travelOf, loopActions } = await import('./present.js');
    const header = { travel: { start: 'town', regions: [{ id: 'town', label: 'the town', places: ['town'] }, { id: 'mill', label: 'the mill', places: ['mill'] }], exits: [{ from: 'town', to: 'mill', cost: 2 }, { from: 'mill', to: 'town', cost: 3, label: 'Walk back down' }] },
        files: [{ id: 'a', visit: { act: { at: 'inn' } } }, { id: 'b', visit: { act: { at: 'loft' } } }, { id: 'c', visit: { region: 'mill' } }, { id: 'd' }] };
    const entities = [{ id: 'town' }, { id: 'inn', within: 'town' }, { id: 'mill' }, { id: 'loft', within: 'mill' }];
    const t = travelOf(header, entities);
    assert.deepEqual(['a', 'b', 'c'].map(t.regionOf), ['town', 'mill', 'mill']);
    assert.deepEqual([t.path('town', 'town').cost, t.path('town', 'mill').cost, t.path('mill', 'town').cost], [0, 2, 3], 'each direction has its own cost');
    assert.deepEqual([t.goLabel(t.exit('town', 'mill')), t.goLabel(t.exit('mill', 'town'))], ['Go to the mill', 'Walk back down'], 'and its own label, where the case gives one');
    assert.equal(travelOf({ files: [] }), null);
    // A list of visits alone has the moves of the cheapest path put in; moves written are taken as they are.
    assert.deepEqual(loopActions(['a', 'b', 'c'], () => 1, () => 0, t), [{ visit: 'a', at: 0 }, { move: 'mill', at: 1 }, { visit: 'b', at: 3 }, { visit: 'c', at: 4 }]);
    assert.deepEqual(loopActions([{ move: 'mill' }, { move: 'town' }, 'a'], () => 1, () => 0, t), [{ move: 'mill', at: 0 }, { move: 'town', at: 2 }, { visit: 'a', at: 5 }]);
});
