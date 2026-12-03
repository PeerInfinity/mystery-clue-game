// The glossary (docs/case-format.md, "The glossary"; docs/authored-stories.md, finding 186): words of the stories'
// time a reader of today may not know, each with its plain meaning. One list is shared by every case
// (`engine/glossary.json`); a case may add to it, replace an entry, or leave one out (`world/glossary.json`). An entry:
// `{word, forms?: [other spellings and plurals], means}`. A meaning says what the word means and nothing of the case.
const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const key = (w) => String(w).toLowerCase();

/** The entries of a case: the shared ones, with the case's own added, put in their place (the same `word`) or left out (`means: null`). */
export function mergeGlossary(shared = [], own = []) {
    const by = new Map(list(shared).map((e) => [key(e.word), e]));
    for (const e of list(own)) { if (e.means == null) by.delete(key(e.word)); else by.set(key(e.word), e); }
    return [...by.values()];
}

const LETTER = /[\p{L}\p{N}]/u;
/**
 * Where a text uses the words: `[{start, end, word}]` in order, none overlapping (the longer word wins). A word is
 * matched whole and whatever its capitals: not inside a longer word, and not as one part of a hyphened one ("press" is
 * not found in "press-room").
 */
export function glossarySpans(text, entries) {
    const low = text.toLowerCase(), found = [];
    const forms = list(entries).flatMap((e) => [e.word, ...list(e.forms)].map((f) => ({ f: key(f), word: e.word }))).sort((a, b) => b.f.length - a.f.length);
    const edge = (i, step) => { const c = text[i]; if (c == null) return true; if (LETTER.test(c)) return false; return !(c === '-' && text[i + step] != null && LETTER.test(text[i + step])); };
    for (const { f, word } of forms) {
        if (!f) continue;
        for (let i = low.indexOf(f); i >= 0; i = low.indexOf(f, i + 1)) {
            const end = i + f.length;
            if (!edge(i - 1, -1) || !edge(end, 1)) continue;
            if (found.some((x) => i < x.end && x.start < end)) continue;
            found.push({ start: i, end, word });
        }
    }
    return found.sort((a, b) => a.start - b.start);
}

/** The entries a text uses, each once, in the order met. */
export function wordsIn(text, entries) {
    const by = new Map(list(entries).map((e) => [e.word, e])), out = [];
    for (const s of glossarySpans(text ?? '', entries)) if (!out.includes(by.get(s.word))) out.push(by.get(s.word));
    return out;
}

/** What is wrong with a list of entries (for the validator and the tests): messages. `texts`: the texts they are for. */
export function glossaryErrors(entries, texts, { own = false } = {}) {
    const out = [], seen = new Set();
    for (const e of list(entries)) {
        const id = e?.word ?? '(no word)';
        if (typeof e?.word !== 'string' || !e.word.trim()) { out.push('glossary: an entry with no `word`'); continue; }
        if (seen.has(key(e.word))) out.push(`glossary: ${id} is entered twice`);
        seen.add(key(e.word));
        if (e.means == null) { if (!own) out.push(`glossary: ${id} has no meaning`); continue; }
        if (typeof e.means !== 'string' || !e.means.trim()) out.push(`glossary: ${id}: \`means\` is a sentence`);
        if (list(e.forms).some((f) => typeof f !== 'string' || !f.trim())) out.push(`glossary: ${id}: \`forms\` are words`);
        if (!list(texts).some((t) => glossarySpans(t, [e]).length)) out.push(`glossary: ${id} is in no text`);
    }
    return out;
}
