// What counts as played, what is kept when a timeline is cleared, and the question box, in a made-up document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ask, KEPT, keptOf, played, QUESTIONS } from './ask.js';

/** What the page saves when a case is only opened (ui/world.js `save`). */
const OPENED = { para: 1, log: ['main:1'], story: 'main', trust: { links: {}, people: {} }, marks: {}, reasoning: [], room: { ways: {}, got: [], route: [] }, links: [], history: [], held: [], solved: {}, tried: {}, layout: 'two', visits: { day: 1, spent: 0, today: [], first: {}, log: [[]], record: [{ loop: 1, actions: [] }] } };

test('a case only opened is not played, whatever papers came with the state', () => {
    assert.equal(played(null), false);
    assert.equal(played({}), false);
    assert.equal(played(OPENED), false);
    assert.equal(played({ ...OPENED, visits: { ...OPENED.visits, first: { letter: 1 }, log: [['letter']] } }), false);
});

test('each thing the player does counts as played', () => {
    const done = {
        log: ['main:1', 'main:2'], para: 2, solved: { q: 1 }, tried: { q: ['e'] }, links: [{ q: 'q', entry: 'e' }], marks: { q: { a: 'crossed' } },
        reasoning: [{ move: 'b', of: 'e' }], held: ['s'], trust: { links: {}, people: { x: 1 } }, room: { ways: { door: 'open' }, got: [], route: [] },
        visits: { ...OPENED.visits, record: [{ loop: 1, actions: [{ visit: 'v', at: 0 }] }] },
    };
    for (const [k, v] of Object.entries(done)) assert.equal(played({ ...OPENED, [k]: v }), true, k);
    assert.equal(played({ ...OPENED, trust: { links: { l: 3 }, people: {} } }), true, 'trust in a link');
});

test('clearing keeps the settings of the page and nothing of the reading', () => {
    const save = { ...OPENED, ...Object.fromEntries(KEPT.map((k) => [k, `set-${k}`])), solved: { q: 1 }, seed: 5 };
    const kept = keptOf(save);
    assert.deepEqual(Object.keys(kept).sort(), [...KEPT].sort());
    assert.equal(played(kept), false);
});

test('the words: loops are named only where there are loops', () => {
    const { startOverThere } = QUESTIONS;
    assert.match(startOverThere({ loops: true }).text, /reasoning, and the earlier loops\. A new loop starts\. Checks/);
    assert.match(startOverThere({ loops: false }).text, /reasoning\. Checks/);
    assert.doesNotMatch(startOverThere({ loops: false }).text, /loop/);
});

/** Enough of a document for the box: elements that hold children and listeners. */
function fakeDocument() {
    const element = (tag) => ({
        tag, children: [], dataset: {}, on: {}, open: false, focused: false,
        append(...xs) { for (const x of xs) { this.children.push(x); x.parent = this; } },
        remove() { this.parent.children = this.parent.children.filter((x) => x !== this); },
        addEventListener(type, fn) { this.on[type] = fn; },
        fire(type) { let stopped = false; this.on[type]?.({ preventDefault: () => { stopped = true; } }); return stopped; },
        showModal() { this.open = true; }, focus() { this.focused = true; },
    });
    const body = element('body');
    return { body, createElement: element };
}
const boxOf = (doc) => doc.body.children[0];
const buttons = (doc) => boxOf(doc).children[1].children;

test('the box answers by its buttons, and is gone after', async () => {
    for (const [i, answer] of [[0, true], [1, false]]) {
        const doc = fakeDocument(), asked = ask(QUESTIONS.playedBefore, doc);
        assert.equal(boxOf(doc).children[0].textContent, QUESTIONS.playedBefore.text);
        assert.deepEqual(buttons(doc).map((b) => b.textContent), ['Clear it', 'Keep it']);
        assert.equal(buttons(doc)[1].focused, true, 'the button that changes nothing has the focus');
        buttons(doc)[i].fire('click');
        assert.equal(await asked, answer);
        assert.equal(doc.body.children.length, 0);
    }
});

test('Esc says no, but not to a question that must be answered', async () => {
    const doc = fakeDocument(), asked = ask(QUESTIONS.startOver, doc);
    boxOf(doc).fire('cancel');
    assert.equal(await asked, false);
    const must = fakeDocument();
    let answered = false;
    ask(QUESTIONS.playedBefore, must).then(() => { answered = true; });
    assert.equal(boxOf(must).fire('cancel'), true, 'the closing is held off');
    boxOf(must).open = false;
    boxOf(must).fire('close');
    await Promise.resolve();
    assert.equal(answered, false);
    assert.equal(boxOf(must).open, true, 'closed by the browser, it is opened again');
});
