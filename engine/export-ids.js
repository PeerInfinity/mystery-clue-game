// What a host is given of a case in place of its people's names (docs/case-format.md, "Roles and export ids";
// docs/authored-stories.md, finding 207). A case that a host keeps data of has `world/export-ids.json`, and every
// person in its `entities.json` a `role` ("the night cleaner"), distinct within the case. The case's own ids and
// strings stay as they are, on the page and in every file here; the export (`visits.json`, `rules.json`) carries
// export ids and role forms only, and the page turns ids back at the bridge.
//
// `world/export-ids.json`:
//   ids:   {entities, papers, facts, observations, questions, effects}: each an object, a case's id → its export id.
//          Only ids that carry a name need a line; a person's id defaults to its role as a slug ("night_cleaner");
//          every other id goes out as it is. (A visit's id is its paper's: `papers`.)
//   text:  the case's strings that name a person, each written once with markers: `{id|page text}` is the page's
//          text on the page and the role of entity `id` in the export, `{id|page text|export text}` gives the
//          export's words outright. The page's rendering must be a string the case has; that string goes out as the
//          export's rendering.
//   allow: words that are also a person's name in the case and may stand in the export ("Marsh" where it is a marsh).
// Pure: no file is read here.

export const NAMESPACES = ['entities', 'papers', 'facts', 'observations', 'questions', 'effects'];
const MARK = /\{([^{}|]+)\|([^{}|]*)(?:\|([^{}]*))?\}/g;
const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** A role as an id: "the usher's flatmate" → "ushers_flatmate". */
export const slug = (role) => plain(role).toLowerCase().replace(/^the\s+/, '').replace(/['’]s\b/g, 's').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
/** A marked string as the page has it. */
export const pageText = (marked) => marked.replace(MARK, (_, id, page) => page);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Words of a name that are no name: titles, and small words.
const TITLES = new Set(['mr', 'mrs', 'miss', 'ms', 'dr', 'captain', 'the', 'of', 'in', 'a', 'an', 'and']);

/**
 * A case's export forms, from its entities and its `export-ids.json` (null: the case has none, and is exported as it
 * is). `out(ns, id)` and `back(ns, id)` turn an id; `text(s, cap)` a string of the case into the export's (`cap`:
 * begun with a capital, as a label or a title is); `name(entity)` an entity's name. `problems()` lists what is wrong
 * with the file itself, `names(value)` every place a person's name still stands in an exported value.
 */
export function makeExport(entities, file) {
    if (!file) return null;
    const people = entities.filter((e) => e.kind === 'person'), byId = new Map(entities.map((e) => [e.id, e]));
    const role = (id) => byId.get(id)?.role;
    const maps = Object.fromEntries(NAMESPACES.map((n) => [n, new Map(Object.entries(file.ids?.[n] ?? {}))]));
    for (const e of people) if (!maps.entities.has(e.id) && e.role) maps.entities.set(e.id, slug(e.role));
    const backs = Object.fromEntries(NAMESPACES.map((n) => [n, new Map([...maps[n]].map(([a, b]) => [b, a]))]));
    const out = (ns, id) => maps[ns].get(id) ?? id, back = (ns, id) => backs[ns].get(id) ?? id;
    const roleText = (marked) => marked.replace(MARK, (_, id, page, own) => own ?? role(id) ?? `{${id}}`);
    const texts = new Map((file.text ?? []).map((m) => [pageText(m), roleText(m)]));
    const used = new Set();
    const text = (s, cap = false) => { if (!texts.has(s)) return s; used.add(s); return cap ? capital(texts.get(s)) : texts.get(s); };
    const name = (e) => (e.kind === 'person' ? e.role ?? e.name : text(e.name));

    // The words that are a name here: each word of a person's name that is no title and not a word of their role
    // (the Keeper's name is a title, and so is "the quay gate-keeper").
    const allow = new Set(file.allow ?? []);
    const tokens = new Set();
    for (const e of people) {
        const own = new Set(plain(e.role ?? '').toLowerCase().split(/[^a-z]+/));
        for (const w of plain(e.name).split(/[^A-Za-z]+/)) if (w && !TITLES.has(w.toLowerCase()) && !own.has(w.toLowerCase())) tokens.add(w);
        if (!own.has(e.id) && !/^(keeper|gatekeeper|figure)$/.test(e.id)) tokens.add(e.id);
    }
    const idLike = (s) => /^[a-z0-9_.:\-/=|]+$/.test(s);
    /** Every place a name stands in `value`: an id (a word of it is a name's, whatever its case) or a text (the name as a word, capital as written). */
    const names = (value) => {
        const found = [];
        const lower = new Set([...tokens].map((t) => t.toLowerCase()));
        const see = (s, where) => {
            if (idLike(s)) { for (const w of s.split(/[^a-z]+/)) if (w && lower.has(w) && !allow.has(w)) found.push(`${where}: the id "${s}" has the name "${w}"`); return; }
            for (const t of tokens) if (/^[A-Z]/.test(t) && !allow.has(t) && new RegExp(`(^|[^A-Za-z])${t}([^A-Za-z]|$)`).test(plain(s))) found.push(`${where}: "${s}" has the name "${t}"`);
        };
        const walk = (v, where) => {
            if (typeof v === 'string') see(v, where);
            else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
            else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { see(k, `${where} (a key)`); walk(x, `${where}.${k}`); }
        };
        walk(value, 'export');
        return [...new Set(found)];
    };
    /** What is wrong with the file and the roles: a person with no role, a role or an export id used twice, a marker for no entity. */
    const problems = (known = {}) => {
        const bad = [];
        for (const e of people) if (!e.role) bad.push(`${e.id}: a person with no role`);
        const roles = people.map((e) => e.role).filter(Boolean);
        for (const r of new Set(roles)) if (roles.filter((x) => x === r).length > 1) bad.push(`the role "${r}" is given to more than one person`);
        for (const n of Object.keys(file.ids ?? {})) if (!NAMESPACES.includes(n)) bad.push(`ids.${n}: no such kind of id`);
        for (const n of NAMESPACES) {
            const all = known[n];
            for (const [a, b] of maps[n]) {
                if (all && !all.has(a)) bad.push(`ids.${n}: the case has no "${a}"`);
                if ([...maps[n]].some(([c, d]) => c !== a && d === b) || all && all.has(b) && !maps[n].has(b) && b !== a) bad.push(`ids.${n}: the export id "${b}" (of "${a}") is used twice`);
            }
        }
        for (const m of file.text ?? []) for (const [, id] of m.matchAll(MARK)) if (!byId.has(id)) bad.push(`text: "${m}" marks "${id}", which is no entity`);
        return bad;
    };
    return { out, back, text, name, role, names, problems, unused: () => [...texts.keys()].filter((s) => !used.has(s)) };
}

/**
 * The bridge's two directions for a case with export ids (ui/bridge.js): what the host says, turned into the page's
 * ids, and what the page says, turned into the host's. With no export forms (`X` null) both leave everything as it is.
 */
export function bridgeIds(X) {
    const id = (v) => v;
    if (!X) return { stateIn: id, questionOut: id, questionIn: id, statusOut: id, stateOut: id, statusIn: id, recordOut: id };
    const list = (ns, dir, l) => (Array.isArray(l) ? l.map((x) => X[dir](ns, x)) : l);
    const record = (dir, r) => (Array.isArray(r) ? r.map((l) => ({ ...l, actions: (l.actions ?? []).map((a) => (a.visit == null ? a : { ...a, visit: X[dir]('papers', a.visit) })) })) : r);
    const state = (dir) => (st) => ({ ...st, ...(st.papers ? { papers: list('papers', dir, st.papers) } : {}), ...(st.solved ? { solved: list('questions', dir, st.solved) } : {}), ...(st.record ? { record: record(dir, st.record) } : {}) });
    const status = (dir) => (d) => ({ ...d, ...(d.question != null ? { question: X[dir]('questions', d.question) } : {}), ...(d.solved ? { solved: list('questions', dir, d.solved) } : {}),
        ...(d.waiting ? { waiting: d.waiting.map((w) => ({ ...w, question: X[dir]('questions', w.question), ways: (w.ways ?? []).map((y) => ({ ...y, papers: list('papers', dir, y.papers), requires: list('questions', dir, y.requires) })) })) } : {}) });
    return { stateIn: state('back'), stateOut: state('out'), questionOut: (q) => X.out('questions', q), questionIn: (q) => X.back('questions', q), statusOut: status('out'), statusIn: status('back'), recordOut: (r) => record('out', r) };
}

/**
 * The present's entries (engine/present.js `presentEntries`) in the host's ids, for a host that compares its record of
 * a loop with them: each entry's id, whose it is, where, and the visit it is of; each account's id, origin and entries.
 */
export function hostPresent({ facts, accounts }, X) {
    if (!X) return { facts, accounts };
    const P = (id) => X.out('papers', id), E = (id) => X.out('entities', id);
    const fid = (id) => { const w = /^walk:(.+)@(\d+)$/.exec(id), m = /^met:(.+):([^:@]+)@(\d+)$/.exec(id); return w ? `walk:${P(w[1])}@${w[2]}` : m ? `met:${P(m[1])}:${E(m[2])}@${m[3]}` : X.out('facts', id); };
    return {
        facts: facts.map((f) => ({ ...f, id: fid(f.id), of: E(f.of), value: E(f.value), ...(f.present ? { present: { ...f.present, visit: P(f.present.visit) } } : {}) })),
        accounts: accounts.map((a) => ({ ...a, id: a.id.replace(/^(acct\.present\.)(.+)$/, (_, head, who) => head + E(who)), origin: E(a.origin), facts: a.facts.map(fid) })),
    };
}
