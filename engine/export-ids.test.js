import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeExport, bridgeIds, hostPresent, slug, pageText } from './export-ids.js';
import { presentEntries } from './present.js';
import { exportVisits, format } from '../scripts/export-visits.mjs';
import { exportCase, format as formatRules } from '../scripts/export-rules.mjs';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const entities = [
    { id: 'aziz', kind: 'person', name: 'Farida Aziz', role: 'the night cleaner' },
    { id: 'reyes', kind: 'person', name: 'Tomas Reyes', role: 'the usher' },
    { id: 'whitaker', kind: 'person', name: 'Joss Whitaker', role: "the usher's flatmate" },
    { id: 'keeper', kind: 'person', name: 'the Keeper', role: 'the Keeper' },
    { id: 'office', kind: 'place', name: 'the office' },
    { id: 'reyes_room', kind: 'place', name: "Tomas's room" },
];
const file = {
    ids: { papers: { tomas: 'usher_desk' }, entities: { reyes_room: 'ushers_room' }, facts: { 'f.reyes_door': 'f.usher_door' }, questions: { 'q.reyes': 'q.usher' } },
    text: ['Ask {aziz|Farida Aziz} in the office', "Call on {whitaker|Joss Whitaker, Tomas's flatmate,} at 14 Weir Street", "{reyes|Tomas}'s room", 'Call on {aziz|Farida Aziz at home|the night cleaner at her flat}'],
};

test('a role as an id, and a marked string as the page has it', () => {
    assert.equal(slug("the usher's flatmate"), 'ushers_flatmate');
    assert.equal(slug('the café manager'), 'cafe_manager');
    assert.equal(pageText("Call on {whitaker|Joss Whitaker, Tomas's flatmate,} at 14 Weir Street"), "Call on Joss Whitaker, Tomas's flatmate, at 14 Weir Street");
});

test('ids go out and come back; a person takes its role; an id with no line is itself', () => {
    const X = makeExport(entities, file);
    assert.equal(X.out('papers', 'tomas'), 'usher_desk');
    assert.equal(X.back('papers', 'usher_desk'), 'tomas');
    assert.equal(X.out('entities', 'aziz'), 'night_cleaner');
    assert.equal(X.out('entities', 'reyes_room'), 'ushers_room');
    assert.equal(X.out('papers', 'office'), 'office');
    assert.equal(X.back('papers', 'office'), 'office');
    assert.equal(makeExport(entities, null), null);
});

test('a string of the case goes out in its role form, and only a string that is marked', () => {
    const X = makeExport(entities, file);
    assert.equal(X.text('Ask Farida Aziz in the office', true), 'Ask the night cleaner in the office');
    assert.equal(X.text("Call on Joss Whitaker, Tomas's flatmate, at 14 Weir Street", true), "Call on the usher's flatmate at 14 Weir Street");
    assert.equal(X.text("Tomas's room"), "the usher's room");
    assert.equal(X.text("Tomas's room", true), "The usher's room");
    assert.equal(X.text('Call on Farida Aziz at home', true), 'Call on the night cleaner at her flat');
    assert.equal(X.text('Look over the booth', true), 'Look over the booth');
    assert.equal(X.name(entities[0]), 'the night cleaner');
    assert.equal(X.name(entities[5]), "the usher's room");
    assert.deepEqual(X.unused(), []);
});

test('a name left in an export is found, in a text and in an id; a title that is a role is no name', () => {
    const X = makeExport(entities, file);
    assert.deepEqual(X.names({ visits: [{ id: 'usher_desk', label: 'Ask the usher', with: ['night_cleaner', 'keeper'] }], note: 'the Keeper offers the hours' }), []);
    assert.equal(X.names({ label: 'Ask Tomas at his desk' }).length, 1);
    assert.equal(X.names({ label: "Tomas's room" }).length, 1);
    assert.equal(X.names({ id: 'f.reyes_door' }).length, 1);
    assert.equal(X.names({ 'q.reyes': 1 }).length, 1);
    assert.equal(X.names({ with: ['aziz'] }).length, 1);
    // A word that is only like a name is none: "Azizi" is not "Aziz", "joss_stick" is no person's id here.
    assert.deepEqual(X.names({ label: 'Ask Azizi' }), []);
    assert.equal(makeExport(entities, { ...file, allow: ['Tomas'] }).names({ label: 'Ask Tomas at his desk' }).length, 0);
});

test('the file is checked: a person with no role, a role twice, an export id twice, a marker for nobody', () => {
    const bad = makeExport([...entities, { id: 'tan', kind: 'person', name: 'Mei Tan' }, { id: 'sousa', kind: 'person', name: 'Ana Sousa', role: 'the usher' }],
        { ids: { papers: { tomas: 'desk', joss: 'desk', gone: 'x' }, rooms: {} }, text: ['Ask {nobody|Nobody}'] }).problems({ papers: new Set(['tomas', 'joss', 'desk']) });
    for (const part of ['tan: a person with no role', 'the role "the usher" is given to more than one person', 'the export id "desk"', 'the case has no "gone"', 'ids.rooms: no such kind', 'which is no entity']) assert.ok(bad.some((b) => b.includes(part)), `${part}: ${bad.join(' | ')}`);
    assert.deepEqual(makeExport(entities, file).problems({ papers: new Set(['tomas', 'office']) }), []);
});

test('the bridge: what the host says comes in as the case\'s ids, what the page says goes out as the host\'s', () => {
    const B = bridgeIds(makeExport(entities, file));
    const host = { story: 's', papers: ['usher_desk', 'office'], solved: ['q.usher', 'q.who'], record: [{ loop: 1, actions: [{ visit: 'usher_desk', at: 2 }] }], lock: 'actions' };
    const page = B.stateIn(host);
    assert.deepEqual(page.papers, ['tomas', 'office']);
    assert.deepEqual(page.solved, ['q.reyes', 'q.who']);
    assert.equal(page.record[0].actions[0].visit, 'tomas');
    assert.equal(page.lock, 'actions');
    assert.deepEqual(B.stateOut(page), host);
    assert.equal(B.questionOut('q.reyes'), 'q.usher');
    assert.equal(B.questionIn('q.usher'), 'q.reyes');
    const status = { state: 'waiting', question: 'q.reyes', solved: ['q.reyes'], waiting: [{ question: 'q.reyes', ways: [{ papers: ['tomas'], requires: ['q.reyes'] }] }] };
    const said = B.statusOut(status);
    assert.equal(JSON.stringify(said).includes('reyes'), false);
    assert.equal(JSON.stringify(said).includes('tomas'), false);
    assert.deepEqual(B.statusIn(said), status);
    // A case with no export forms: everything as it is.
    assert.equal(bridgeIds(null).stateIn(host), host);
});

// Every case a host keeps data of: its export on file is the export, and the export throws where a name is left.
const hosted = ['cases/custom-house-fire', ...fs.readdirSync(path.join(ROOT, 'cases/miniatures')).map((d) => `cases/miniatures/${d}`)].filter((d) => fs.existsSync(path.join(ROOT, d, 'world/export-ids.json')));
test('the hosted cases: the export on file is the export in the host\'s forms, free of names', () => {
    assert.ok(hosted.length >= 7, `${hosted.length} hosted cases`);
    for (const d of hosted) {
        const dir = path.join(ROOT, d);
        if (fs.existsSync(path.join(dir, 'visits.json'))) assert.equal(fs.readFileSync(path.join(dir, 'visits.json'), 'utf8'), format(exportVisits(dir)), `${d}: visits.json is not its export`);
        if (fs.existsSync(path.join(dir, 'rules.json'))) assert.equal(fs.readFileSync(path.join(dir, 'rules.json'), 'utf8'), formatRules(exportCase(dir)), `${d}: rules.json is not its export`);
    }
});

test('the hosted cases: the present\'s entries in the host\'s ids name no person, and are as many', () => {
    for (const d of hosted) {
        const R = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, d, 'world', f), 'utf8'));
        const header = R('case.json'), own = presentEntries(header, R('facts.json').facts);
        if (!own.facts.length) continue;
        const X = makeExport(R('entities.json').entities, R('export-ids.json')), out = hostPresent(own, X);
        assert.equal(out.facts.length, own.facts.length);
        assert.equal(new Set(out.facts.map((f) => f.id)).size, out.facts.length, `${d}: two entries share an id`);
        // (The paragraph an entry is offered from is the case's own text reference, not an id a host keeps.)
        assert.deepEqual(X.names(out.facts.map(({ id, of, value, present }) => ({ id, of, value, present }))), [], d);
        assert.deepEqual(X.names(out.accounts.map(({ id, origin, facts }) => ({ id, origin, facts }))), [], d);
    }
});
