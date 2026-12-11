// Translates a story's logic (structure.json with `papers`) into Archipelago logic, in the rules.json format of the
// Archipelago-CC repository (its world generator turns such a file into an APWorld):
//   node scripts/export-rules.mjs <case dir> [out file]      (default out: <case dir>/rules.json)
// Papers are the items; a question solved (right answer, evidence linked) is a location check; the goal question is an
// event holding Victory. A question's rule is a fixed list of papers: its own and those of every question it requires,
// since right or wrong does not enter the logic (docs/archipelago-plan.md, "The logic"). Location names are neutral
// ("Question 07"): they are visible to the whole multiworld, and a question's wording can give things away; the real
// ids are in the slot data (`world[1].slot_data.mystery`). Papers are named by their titles, which name only a source.
import { caseRules } from './case-rules.mjs';
import { exportForms } from './export-visits.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { caseLogic } from '../engine/delivery.js';

const PLAYER = '1';
const TRUE = { rule: 'True_' };

// Every set of papers that opens a question: one per choice of alternative in its own `needs` and in those of the
// questions it requires, the paper that raises each included.
export function paperSets(s) {
    const frame = new Set(s.frame.map((f) => f.id));
    const clues = new Map(s.clues.map((c) => [c.id, c]));
    const questions = new Map(s.questions.map((q) => [q.id, q]));
    const memo = new Map();
    const sets = (id, trail = []) => {
        if (memo.has(id)) return memo.get(id);
        if (trail.includes(id)) throw new Error(`a loop of requires: ${[...trail, id].join(' -> ')}`);
        const q = questions.get(id);
        if (!q) throw new Error(`no question ${id}`);
        let out = q.needs.map((set) => {
            const own = new Set(q.raised === 'main' ? [] : [q.raised]);
            for (const c of set) {
                if (frame.has(c)) continue;
                if (!clues.has(c)) throw new Error(`${id}: no clue ${c}`);
                own.add(clues.get(c).paper);
            }
            return own;
        });
        for (const r of q.requires ?? []) {
            const theirs = sets(r, [...trail, id]);
            out = out.flatMap((a) => theirs.map((b) => new Set([...a, ...b])));
        }
        // An alternative that contains another is never the one needed.
        out = out.filter((a, i) => !out.some((b, j) => j !== i && b.size <= a.size && [...b].every((p) => a.has(p)) && (b.size < a.size || j < i)));
        memo.set(id, out);
        return out;
    };
    return new Map(s.questions.map((q) => [q.id, sets(q.id)]));
}

// The same from a case's own logic (engine/delivery.js caseLogic with its implications): a question's `ways`, each
// with the papers it asks for and the questions it rests on, whose own sets are multiplied in. A question without
// ways (no implications written for it) has its one list of papers and its `requires`, as before.
export function logicPaperSets(logic) {
    const questions = new Map(logic.questions.map((q) => [q.id, q]));
    const memo = new Map();
    const least = (out) => out.filter((a, i) => !out.some((b, j) => j !== i && b.size <= a.size && [...b].every((p) => a.has(p)) && (b.size < a.size || j < i)));
    const sets = (id, trail = []) => {
        if (memo.has(id)) return memo.get(id);
        if (trail.includes(id)) throw new Error(`a loop of requires: ${[...trail, id].join(' -> ')}`);
        const q = questions.get(id);
        if (!q) throw new Error(`no question ${id}`);
        const own = q.ways ?? q.sets.map((set) => ({ papers: [...set], requires: q.requires ?? [] }));
        const out = least(own.flatMap((w) => w.requires.reduce((acc, r) => acc.flatMap((a) => sets(r, [...trail, id]).map((b) => new Set([...a, ...b]))), [new Set(w.papers)])));
        memo.set(id, out);
        return out;
    };
    return new Map(logic.questions.map((q) => [q.id, sets(q.id)]));
}

/** A case's logic with its implications, from its world files; null when it has none written (the structure's logic is used). */
export function worldLogic(dir) {
    const R = (f) => JSON.parse(fs.readFileSync(`${dir}/world/${f}`, 'utf8'));
    if (!fs.existsSync(`${dir}/world/implications.json`)) return null;
    const header = R('case.json');
    return caseLogic({ questions: R('questions.json').questions, observations: R('observations.json').observations, facts: R('facts.json').facts, files: header.files ?? [], delivery: header.delivery, implications: caseRules(dir) });
}

// `logic`: the case's own logic with its implications (worldLogic), when it has them: a question's rule is then any
// one of the ways to its answer, and the slot data says that the page must mark the answers from the evidence (a rule
// that asks for less than every piece is only true of that way of playing).
export function exportRules(s, version = null, logic = null) {
    const title = new Map(s.papers.map((p) => [p.id, p.title]));
    if (new Set(title.values()).size !== title.size) throw new Error('two papers share a title');
    const start = new Set(s.delivery?.start ?? []);
    const sets = logic ? logicPaperSets(logic) : paperSets(s);
    for (const q of s.questions) if (!sets.has(q.id)) throw new Error(`${q.id}: the case's logic has no such question`);
    const names = (set) => s.papers.filter((p) => set.has(p.id) && !start.has(p.id)).map((p) => p.title);
    // The papers held from the start are no items: two ways that differ only in those are one, and a way that asks
    // for all another does, and more, is left out.
    const rule = (id) => {
        const lists = sets.get(id).map((set) => names(set));
        const least = lists.filter((a, i) => !lists.some((b, j) => j !== i && b.length <= a.length && b.every((n) => a.includes(n)) && (b.length < a.length || j < i)));
        const alts = least.map((n) => (n.length === 0 ? TRUE : n.length === 1 ? { rule: 'Has', args: { item_name: n[0] } } : { rule: 'HasAll', args: { item_names: n } }));
        return alts.some((r) => r === TRUE) ? TRUE : alts.length === 1 ? alts[0] : { rule: 'Or', children: alts };
    };

    // The game's name is its identity on a server and becomes a file name (no colon: Windows cannot check one out).
    const ap = s.archipelago;
    if (!ap?.game_name || /[:\\/*?"<>|]/.test(ap.game_name)) throw new Error('archipelago.game_name is missing or cannot be a file name');
    const game = ap.game_name, directory = ap.game_directory;
    // Ids are pinned in the structure (`ap`) and never change: a room's save and the page's map are by id.
    const ids = [...s.papers.map((p) => ['item', p.id, p.ap]), ['item', 'nothing', ap.nothing_id], ['item', 'victory', ap.victory_id], ...s.questions.map((q) => ['location', q.id, q.ap])];
    for (const [kind, id, n] of ids) {
        if (!Number.isInteger(n)) throw new Error(`${id}: no pinned Archipelago id`);
        if (ids.some(([k, other, m]) => k === kind && other !== id && m === n)) throw new Error(`${id}: its Archipelago id ${n} is used twice`);
    }
    const NOTHING = 'Nothing new', VICTORY = 'Victory';
    const others = s.questions.filter((q) => q.id !== s.goal);
    const earned = s.papers.filter((p) => !start.has(p.id));
    if (earned.length > others.length) throw new Error(`${earned.length} papers to earn and only ${others.length} questions besides the goal`);
    const label = new Map(others.map((q) => [q.id, `Question ${String(q.ap - 999).padStart(2, '0')}`]));
    label.set(s.goal, 'The case solved');

    const items = {};
    s.papers.forEach((p) => { items[p.title] = { name: p.title, id: p.ap, groups: ['Everything', 'Papers'], classification: 'progression', type: null, max_count: 1 }; });
    items[NOTHING] = { name: NOTHING, id: ap.nothing_id, groups: ['Everything'], classification: 'filler', type: null, max_count: others.length - earned.length };
    items[VICTORY] = { name: VICTORY, id: null, groups: ['Event'], classification: 'progression', event: true, type: 'Event', max_count: 1 };

    const locations = others.map((q) => ({ name: label.get(q.id), id: q.ap, access_rule: rule(q.id) }));
    locations.push({ name: label.get(s.goal), id: null, access_rule: rule(s.goal), item: { name: VICTORY, player: 1, advancement: true, type: 'Event' }, locked: true, event: true });

    const counts = Object.fromEntries(earned.map((p) => [p.title, 1]));
    if (others.length > earned.length) counts[NOTHING] = others.length - earned.length;
    counts[VICTORY] = 1;

    return {
        schema_version: 3,
        game_name: game,
        game_directory: directory,
        archipelago_version: '0.6.7',
        generation_seed: 0,
        player_names: { [PLAYER]: 'Player1' },
        regions: { [PLAYER]: {
            Menu: { name: 'Menu', exits: [{ name: 'The case opens', connected_region: 'The case', access_rule: TRUE }], locations: [] },
            'The case': { name: 'The case', exits: [], locations },
        } },
        start_regions: { [PLAYER]: { default: ['Menu'], available: [] } },
        items: { [PLAYER]: items },
        item_groups: { [PLAYER]: ['Everything', 'Papers'] },
        itempool_counts: { [PLAYER]: counts },
        progression_mapping: { [PLAYER]: {} },
        starting_items: { [PLAYER]: s.papers.filter((p) => start.has(p.id)).map((p) => p.title) },
        // slot_data.mystery: what the neutral names stand for, and which version of the case this is, for the page's side
        // of the bridge. The world generator carries it into the slot's data and into an exported preset.
        world: { [PLAYER]: { game, world_class_name: 'MysteryWorld', options: {}, world_directory: directory, option_definitions: {},
            slot_data: { mystery: { story: s.story, version, ...(logic ? { answers: 'evidence' } : {}), goal: s.goal, locations: Object.fromEntries([...label].map(([q, name]) => [name, q])), items: Object.fromEntries(s.papers.map((p) => [p.title, p.id])) } } } },
        exporter: {},
        game_info: { [PLAYER]: { completion_condition: { type: 'item_check', item: VICTORY } } },
        helpers: {},
    };
}

/**
 * The rules in the host's forms, for a case with export forms: each paper's title (an item's name, wherever the rules
 * name it) in its role form, the slot data's ids as export ids, and no person's name left anywhere (or it throws).
 */
function inHostForms(doc, X, s, dir) {
    const title = new Map(s.papers.map((p) => [p.title, X.text(p.title, true)]));
    if (new Set(title.values()).size !== title.size) throw new Error(`${dir}: two papers share a title in the export`);
    const T = (t) => title.get(t) ?? t;
    const rule = (r) => (!r || typeof r !== 'object' ? r : Array.isArray(r) ? r.map(rule) : { ...r, ...(r.args ? { args: { ...r.args, ...(r.args.item_name ? { item_name: T(r.args.item_name) } : {}), ...(r.args.item_names ? { item_names: r.args.item_names.map(T) } : {}) } } : {}), ...(r.children ? { children: r.children.map(rule) } : {}) });
    const keys = (o, f = (x) => x) => Object.fromEntries(Object.entries(o).map(([k, x]) => [T(k), f(x)]));
    for (const region of Object.values(doc.regions[1])) for (const l of region.locations) l.access_rule = rule(l.access_rule);
    doc.items[1] = keys(doc.items[1], (i) => ({ ...i, name: T(i.name) }));
    doc.itempool_counts[1] = keys(doc.itempool_counts[1]);
    doc.starting_items[1] = doc.starting_items[1].map(T);
    const m = doc.world[1].slot_data.mystery;
    m.goal = X.out('questions', m.goal);
    m.locations = Object.fromEntries(Object.entries(m.locations).map(([name, q]) => [name, X.out('questions', q)]));
    m.items = Object.fromEntries(Object.entries(m.items).map(([t, id]) => [T(t), X.out('papers', id)]));
    const known = { papers: new Set(s.papers.map((p) => p.id)), questions: new Set(s.questions.map((q) => q.id)) };
    const wrong = [...X.problems(known), ...X.unused().map((t) => `text: nothing exported reads "${t}"`), ...X.names(doc)];
    if (wrong.length) throw new Error(`${dir}: the export is not free of names, or its forms are wrong:\n  ${wrong.join('\n  ')}`);
}

// The structure and its version: a hash of the file, so that the page can refuse a slot made from another version.
export function readStructure(file) {
    const text = fs.readFileSync(file, 'utf8');
    return [JSON.parse(text), crypto.createHash('sha256').update(text).digest('hex').slice(0, 12)];
}
/**
 * A case's export: its structure (names, ids), and its own logic where its implications are written. The version
 * covers both files and the exported logic itself, since rules also come from the typed forms by the engine: a
 * change there changes what a question needs with neither file touched (2026-11-24). The page reads the version
 * from rules.json (ui/world.js), and a test keeps that file the export of the case.
 */
export function exportCase(dir, { internal = false } = {}) {
    const [s, v] = readStructure(`${dir}/structure.json`);
    const imp = `${dir}/world/implications.json`;
    // A case with export forms (engine/export-ids.js): they are part of the version, since a host is built on its ids.
    const X = internal ? null : exportForms(dir), forms = X ? fs.readFileSync(`${dir}/world/export-ids.json`, 'utf8') : '';
    const version = fs.existsSync(imp) || forms ? crypto.createHash('sha256').update(v + (fs.existsSync(imp) ? fs.readFileSync(imp, 'utf8') : '') + forms).digest('hex').slice(0, 12) : v;
    const logic = worldLogic(dir), draft = exportRules(s, version, logic);
    const doc = logic ? exportRules(s, crypto.createHash('sha256').update(version + JSON.stringify(draft.regions ?? draft)).digest('hex').slice(0, 12), logic) : draft;
    // `case`: the case's directory as the page's `?case=` wants it, for the web client that frames the page. Not part of the version.
    if (X) inHostForms(doc, X, s, dir);
    doc.world[1].slot_data.mystery.case = path.relative(path.join(path.dirname(new URL(import.meta.url).pathname), '..'), path.resolve(dir)).split(path.sep).join('/');
    return doc;
}

// One section to a line where that keeps the file readable: a location, an item.
export function format(doc) {
    const line = (v) => JSON.stringify(v);
    const p = PLAYER, r = doc.regions[p];
    const out = [];
    out.push('{');
    for (const k of ['schema_version', 'game_name', 'game_directory', 'archipelago_version', 'generation_seed', 'player_names']) out.push(`  ${line(k)}: ${line(doc[k])},`);
    out.push(`  "regions": {"${p}": {`);
    const regionNames = Object.keys(r);
    regionNames.forEach((name, i) => {
        out.push(`    ${line(name)}: {"name": ${line(name)}, "exits": ${line(r[name].exits)}, "locations": [`);
        r[name].locations.forEach((l, j) => out.push(`      ${line(l)}${j < r[name].locations.length - 1 ? ',' : ''}`));
        out.push(`    ]}${i < regionNames.length - 1 ? ',' : ''}`);
    });
    out.push('  }},');
    out.push(`  "start_regions": ${line(doc.start_regions)},`);
    out.push(`  "items": {"${p}": {`);
    const itemNames = Object.keys(doc.items[p]);
    itemNames.forEach((name, i) => out.push(`    ${line(name)}: ${line(doc.items[p][name])}${i < itemNames.length - 1 ? ',' : ''}`));
    out.push('  }},');
    const rest = ['item_groups', 'itempool_counts', 'progression_mapping', 'starting_items', 'world', 'exporter', 'game_info', 'helpers'];
    rest.forEach((k, i) => out.push(`  ${line(k)}: ${line(doc[k])}${i < rest.length - 1 ? ',' : ''}`));
    out.push('}');
    return out.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const dir = process.argv[2];
    if (!dir) { console.error('usage: node scripts/export-rules.mjs <case dir> [out file]'); process.exit(2); }
    const out = process.argv[3] ?? `${dir}/rules.json`;
    const doc = exportCase(dir);
    fs.writeFileSync(out, format(doc));
    const locs = doc.regions[PLAYER]['The case'].locations;
    const alts = locs.filter((l) => l.access_rule.rule === 'Or').length;
    if (fs.existsSync(`${dir}/world/implications.json`)) console.log(`the logic is the case's implications: ${alts} of ${locs.length} locations have more than one way`);
    console.log(`${out}: ${locs.length} locations (1 the goal), ${Object.keys(doc.items[PLAYER]).length} items, ${doc.starting_items[PLAYER].length} papers at the start`);
}
