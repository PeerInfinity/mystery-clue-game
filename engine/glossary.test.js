import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeGlossary, glossarySpans, wordsIn, glossaryErrors } from './glossary.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const shared = JSON.parse(fs.readFileSync(path.join(ROOT, 'engine/glossary.json'), 'utf8')).words;

test('glossary: a word is matched whole, whatever its capitals, and not as part of a hyphened word', () => {
    const es = [{ word: 'press', means: 'a cupboard' }, { word: 'counting-house', means: 'an office' }, { word: 'loom', forms: ['looms'], means: 'a machine' }];
    const text = 'The Press stood in the counting-house; the press-room and the looms were beyond. He was hard-pressed.';
    assert.deepEqual(glossarySpans(text, es).map((s) => [text.slice(s.start, s.end), s.word]), [['Press', 'press'], ['counting-house', 'counting-house'], ['looms', 'loom']]);
    assert.deepEqual(wordsIn('looms and looms', es).map((e) => e.word), ['loom']);
});

test('glossary: the longer word wins where two overlap', () => {
    const es = [{ word: 'shed', means: 'a' }, { word: 'weaving shed', means: 'b' }];
    assert.deepEqual(glossarySpans('in the weaving shed', es).map((s) => s.word), ['weaving shed']);
});

test('glossary: a case adds an entry, puts one in the place of a shared one, or leaves one out', () => {
    const got = mergeGlossary([{ word: 'press', means: 'a' }, { word: 'copper', means: 'b' }], [{ word: 'Press', means: 'c' }, { word: 'copper', means: null }, { word: 'hands', means: 'd' }]);
    assert.deepEqual(got.map((e) => [e.word, e.means]), [['Press', 'c'], ['hands', 'd']]);
});

test('glossary: what is wrong with a list is said', () => {
    assert.deepEqual(glossaryErrors([{ word: 'press', means: 'a cupboard' }], ['the press']), []);
    assert.match(glossaryErrors([{ word: 'quern', means: 'a hand mill' }], ['the press'])[0], /in no text/);
    assert.match(glossaryErrors([{ word: 'press', means: null }], ['the press'])[0], /no meaning/);
    assert.deepEqual(glossaryErrors([{ word: 'press', means: null }], ['the press'], { own: true }), []);
    assert.match(glossaryErrors([{ word: 'press', means: 'a' }, { word: 'Press', means: 'b' }], ['the press']).join(), /twice/);
});

test('glossary: every shared entry is well formed and is a word of some case', () => {
    const texts = [];
    const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.txt')) texts.push(fs.readFileSync(p, 'utf8')); } };
    walk(path.join(ROOT, 'cases'));
    assert.deepEqual(glossaryErrors(shared, texts), []);
});
