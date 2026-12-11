// A case with visits (docs/case-format.md, "Visits in the present") as a substrate needs it: the day, each visit with
// what it takes and waits for, the papers, and what the goal's answer needs, with a version. For Archipelago-CC's
// Action Nodes, where the day is played in a multiworld (docs/authored-stories.md, finding 140).
//   node scripts/export-visits.mjs <dir>      writes <dir>/visits.json;  --check: writes nothing, exits 1 if it would change
// `{story, case, version, unit, day, visits: [{id, label, cost, after, needs, paper: {id, title}}], questions: [{id,
// ways: [{papers, requires}]}], goal: {question, papers: [[paper, ...], ...], ways}}`: `after` alternative sets of visits made earlier the same day; `needs.read` papers
// held (each is some visit's scene) and `needs.solved` questions solved, from any day; `goal.papers` alternative sets
// of papers, one of which the goal's answer needs, by the case's own logic (engine/delivery.js `caseLogic`: the
// papers its essential observations' entries are told in). `questions` has every question the logic covers, each with
// its `ways`: alternative ways to its answer, the papers a way needs held and the questions it `requires` solved
// first; `goal.ways` the goal's, and `goal.papers` is kept for a reader of the earlier shape. The version is a hash of all the rest: the page reads it
// here when it is framed by a multiworld's client, and refuses a slot made from another.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { caseLogic } from '../engine/delivery.js';
import { parseRef } from '../engine/refs.js';
import { clockOf, travelOf, typedVisits, visitWindows } from '../engine/present.js';
import { makeExport } from '../engine/export-ids.js';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
/** A question's ways to its answer, each the papers held and the questions solved first: the logic's own where two ways rest on different questions, else each set of papers with what the question requires. */
const waysOf = (q) => (q.ways ?? q.sets.map((set) => ({ papers: [...set], requires: q.requires ?? [] }))).map((w) => ({ papers: [...w.papers].sort(), requires: [...w.requires].sort() }));
/** A case's export forms (engine/export-ids.js), from its files; null for a case with no `world/export-ids.json`. */
export function exportForms(dir) {
    const f = path.join(dir, 'world', 'export-ids.json');
    if (!fs.existsSync(f)) return null;
    return makeExport(JSON.parse(fs.readFileSync(path.join(dir, 'world', 'entities.json'), 'utf8')).entities, JSON.parse(fs.readFileSync(f, 'utf8')));
}
/**
 * The export in the host's forms, for a case with export forms: every id as its export id, every string that names
 * a person in its role form, each question's `ask`, and no person's name left anywhere (or it throws).
 */
function inHostForms(body, X, questions) {
    const P = (id) => (id == null ? id : X.out('papers', id)), E = (id) => X.out('entities', id), Q = (id) => X.out('questions', id), FX = (id) => X.out('effects', id);
    const deep = (v, f) => (Array.isArray(v) ? v.map((x) => deep(x, f)) : f(v));
    const ways = (l) => l.map((w) => ({ ...w, papers: w.papers.map(P).sort(), requires: w.requires.map(Q).sort() }));
    for (const v of body.visits) {
        v.id = P(v.id); v.label = X.text(v.label, true); v.after = deep(v.after, P);
        v.needs.read = v.needs.read.map(P); v.needs.solved = v.needs.solved.map(Q);
        if (v.needs.caused) v.needs.caused = v.needs.caused.map(FX);
        v.paper = { id: P(v.paper.id), title: X.text(v.paper.title, true) };
        for (const k of ['causes', 'shuts']) if (v[k]) v[k] = v[k].map(k === 'causes' ? FX : P);
        if (v.act) v.act = { of: E(v.act.of), at: E(v.act.at), with: v.act.with.map(E) };
        if (v.window) v.window = { ...v.window, ...(v.window.fact != null ? { fact: X.out('facts', v.window.fact) } : {}), ...('told_in' in v.window ? { told_in: P(v.window.told_in) } : {}) };
        if ('after_told_in' in v) v.after_told_in = P(v.after_told_in);
    }
    const ask = new Map(questions.map((q) => [q.id, q.ask ?? q.label ?? null]));
    body.questions = body.questions.map((q) => ({ id: Q(q.id), ask: ask.get(q.id) == null ? null : X.text(ask.get(q.id), true), ways: ways(q.ways) }));
    body.goal = { question: Q(body.goal.question), papers: body.goal.papers.map((s) => s.map(P).sort()), ways: ways(body.goal.ways) };
    if (body.effects) body.effects = body.effects.map((e) => ({ id: FX(e.id), label: X.text(e.label) }));
    if (body.entities) body.entities = body.entities.map((e) => ({ id: E(e.id), kind: e.kind, name: X.name(e) }));
    if (body.observations) body.observations = body.observations.map((o) => ({ ...o, id: X.out('observations', o.id), q: Q(o.q), papers: o.papers.map(P).sort(), requires: o.requires.map(Q).sort() }));
    return body;
}
/** `internal`: the case's own ids and strings, for a check that plays the page by them (no file is such an export). */
export function exportVisits(dir, { internal = false } = {}) {
    const W = path.join(dir, 'world'), R = (f) => JSON.parse(fs.readFileSync(path.join(W, f), 'utf8'));
    const header = R('case.json'), questions = R('questions.json').questions;
    const files = (header.files ?? []).filter((f) => f.visit);
    if (!files.length) throw new Error(`${dir}: no file with a visit`);
    const logic = caseLogic({ questions, observations: R('observations.json').observations, facts: R('facts.json').facts, files: header.files, delivery: header.delivery });
    // The goal: the one the case's structure names (a case with several questions the story answers), else the first the story answers.
    const structure = JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8'));
    const goal = questions.find((q) => q.id === structure.goal) ?? questions.find((q) => q.answer != null && Number.isInteger(q.answer_given_at)) ?? questions[0];
    const body = {
        story: structure.story,
        case: path.relative(ROOT, path.resolve(dir)).split(path.sep).join('/'),
        unit: header.delivery?.unit ?? 'hour', day: header.delivery.day,
        visits: files.map((f) => ({ id: f.id, label: f.visit.label, cost: f.visit.cost ?? 1, after: f.visit.after ?? [], needs: { read: f.visit.needs?.read ?? [], solved: f.visit.needs?.solved ?? [] }, paper: { id: f.id, title: f.title } })),
        questions: logic.questions.map((q) => ({ id: q.id, ways: waysOf(q) })),
        goal: { question: goal.id, papers: logic.questions.find((q) => q.id === goal.id).sets.map((s) => [...s].sort()), ways: waysOf(logic.questions.find((q) => q.id === goal.id)) },
    };
    // Effects (finding 201), for a case that has them (the others' exports, and versions, stand): the effects named,
    // and on a visit what it `causes`, what it `shuts`, and under `needs` what must have been `caused` this loop.
    if ((header.effects ?? []).length) {
        body.effects = header.effects.map((e) => ({ id: e.id, label: e.label }));
        for (const v of body.visits) {
            const own = header.files.find((f) => f.id === v.id).visit;
            if (own.causes?.length) v.causes = own.causes;
            if (own.shuts?.length) v.shuts = own.shuts;
            if (own.needs?.caused?.length) v.needs.caused = own.needs.caused;
        }
    }
    // Regions (finding 204), for a case that has them: where a loop begins, what moving between regions costs, the
    // regions, and each visit's.
    if (header.travel) {
        const tr = travelOf(header, R('entities.json').entities);
        body.travel = { start: header.travel.start, exits: tr.exits.map((e) => ({ from: e.from, to: e.to, cost: e.cost, ...(e.label ? { label: e.label } : {}) })), regions: tr.regions };
        for (const v of body.visits) v.region = tr.regionOf(v.id);
    }
    // The present, typed (engine/present.js; finding 177), for a case that has it (so that the export, and the version,
    // of a case without it is what it was): what the case calls one run of the day, the named time each unit begins at
    // (one more than the day's units: unit u runs from `clock[u]` to `clock[u + 1]`), each visit's `act` (who goes, to
    // what place, whom they find there), the entities those name, and each observation with the papers its entries are
    // told in and the questions it rests on (so that a host can say in which loop it was first all to hand).
    const typed = typedVisits(header), clock = clockOf(header);
    if (typed.length && clock) {
        const times = new Map(R('times.json').times.map((t) => [t.id, t])), entities = new Map(R('entities.json').entities.map((e) => [e.id, e]));
        const facts = new Map(R('facts.json').facts.map((f) => [f.id, f])), visitIds = new Set(files.map((f) => f.id));
        const paperOf = (id) => { const made = /^(?:walk|met):([^:@]+)/.exec(id)?.[1]; if (made) return visitIds.has(made) ? made : null; const r = parseRef(facts.get(id)?.given_at ?? facts.get(id)?.para); return r && visitIds.has(r.story) ? r.story : null; };
        body.span = header.delivery.span ?? 'day';
        body.clock = clock.map((id) => ({ id, label: times.get(id)?.label ?? id }));
        // `window`: the units a visit can begin at (from <= u < to), and the entry it follows from; going early waits.
        const windows = visitWindows(header, [...facts.values()]);
        for (const v of body.visits) { const t = typed.find((x) => x.file === v.id); if (t) v.act = { of: t.of, at: t.at, with: t.with }; const w = windows.get(v.id); if (header.files.find((f) => f.id === v.id).visit.window) v.window = w; }
        // A box that tells only what was learnt (`delivery.box: "learnt"`; finding 199), for a case that has it: `box`,
        // and where each thing a visit waits on is told, so that a host can keep it back until then: `window.told_in`
        // the paper the window's entry is told in, and `after_told_in` the same for the reason of `after` (a visit
        // with `after_from`). Null: the main story tells it, known from the start. A window with no entry is told
        // nowhere and has no `told_in`: the label says the hour.
        if (header.delivery?.box === 'learnt') {
            body.box = 'learnt';
            for (const v of body.visits) {
                const own = header.files.find((f) => f.id === v.id).visit;
                if (v.window?.fact) v.window = { ...v.window, told_in: paperOf(v.window.fact) };
                // (The reason of what must come first: of `after`, and of `needs.caused` too.)
                if (own.after_from) v.after_told_in = paperOf(own.after_from);
            }
        }
        body.entities = [...new Set(typed.flatMap((t) => [t.of, t.at, ...t.with]))].map((id) => ({ id, kind: entities.get(id)?.kind ?? null, name: entities.get(id)?.name ?? id }));
        body.observations = R('observations.json').observations.map((o) => ({
            id: o.id, q: o.q, essential: !!o.essential,
            papers: [...new Set(o.from.flatMap((e) => (typeof e === 'string' ? [e] : Array.isArray(e?.any) ? e.any : e?.doubted ? [e.doubted] : [])).map(paperOf).filter(Boolean))].sort(),
            requires: o.from.filter((e) => e?.solved).map((e) => e.solved).sort(),
        }));
    }
    const X = internal ? null : exportForms(dir);
    if (X) {
        const all = R('entities.json').entities;
        // (The entities exported keep their own names until here: a place named for a person has a marked string.)
        if (body.entities) body.entities = body.entities.map((e) => ({ ...e, role: all.find((x) => x.id === e.id)?.role }));
        inHostForms(body, X, questions);
        const known = { entities: new Set(all.map((e) => e.id)), papers: new Set((header.files ?? []).map((f) => f.id)), facts: new Set(R('facts.json').facts.map((f) => f.id)), observations: new Set(R('observations.json').observations.map((o) => o.id)), questions: new Set(questions.map((q) => q.id)), effects: new Set((header.effects ?? []).map((e) => e.id)) };
        const wrong = [...X.problems(known), ...X.unused().map((t) => `text: nothing exported reads "${t}"`), ...X.names(body)];
        if (wrong.length) throw new Error(`${dir}: the export is not free of names, or its forms are wrong:\n  ${wrong.join('\n  ')}`);
    }
    const version = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 12);
    const { story, case: c, ...rest } = body;
    return { story, case: c, version, ...rest };
}
/** The file as it is kept: a visit a line. */
export const format = (d) => `{\n  "story": ${JSON.stringify(d.story)}, "case": ${JSON.stringify(d.case)}, "version": ${JSON.stringify(d.version)},\n  "unit": ${JSON.stringify(d.unit)}, "day": ${d.day},\n  "visits": [\n${d.visits.map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ],\n  "questions": [\n${d.questions.map((q) => `    ${JSON.stringify(q)}`).join(',\n')}\n  ],\n  "goal": ${JSON.stringify(d.goal)}${d.effects ? `,\n  "effects": ${JSON.stringify(d.effects)}` : ''}${d.travel ? `,\n  "travel": ${JSON.stringify(d.travel)}` : ''}${d.clock ? `,\n  "span": ${JSON.stringify(d.span)},${d.box ? ` "box": ${JSON.stringify(d.box)},` : ''}\n  "clock": ${JSON.stringify(d.clock)},\n  "entities": [\n${d.entities.map((e) => `    ${JSON.stringify(e)}`).join(',\n')}\n  ],\n  "observations": [\n${d.observations.map((o) => `    ${JSON.stringify(o)}`).join(',\n')}\n  ]` : ''}\n}\n`;

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
    const check = process.argv.includes('--check'), dir = process.argv.slice(2).find((a) => !a.startsWith('--'));
    const file = path.join(dir, 'visits.json'), text = format(exportVisits(dir));
    const same = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
    if (same) console.log('nothing to change'); else if (check) console.log(`would change: ${file}`); else { fs.writeFileSync(file, text); console.log(`written: ${file}`); }
    process.exit(check && !same ? 1 : 0);
}
