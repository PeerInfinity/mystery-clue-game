// The present of a case with visits, typed (docs/case-format.md, "The present, typed"; docs/authored-stories.md,
// finding 177). A visit may say what it is (`visit.act: {at: <place>, with?: [<person>, ...], of?: <who goes>}`), and
// the case names the times of the day's units (`delivery.clock`: time ids, one more than the day has units, so unit u
// runs from `clock[u]` to `clock[u + 1]`). From the two come timeline entries: where the one who goes was ("walk"),
// and where the people met were, as that one saw them ("met"). They are worked out for every unit a visit could start
// at; which of them hold is the page's to say, from the record of each loop (`loopActions`).
import { pathBetween } from './loop.js';

const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

export const WALK_ACCOUNT = 'acct.present';

/** The case's clock (time ids, day + 1 of them), or null when it names none. */
export const clockOf = (header) => (Array.isArray(header.delivery?.clock) ? header.delivery.clock : null);

/** The visits that say what they are: [{file, cost, from, of, at, with}]. `of` defaults to the first narrator. */
export function typedVisits(header) {
    const who = header.narrators?.[0]?.id ?? null;
    return (header.files ?? []).filter((f) => f.visit?.act).map((f) => ({ file: f.id, cost: f.visit.cost ?? 1, from: f.delivered ?? 1, of: f.visit.act.of ?? who, at: f.visit.act.at, with: list(f.visit.act.with) }));
}

/**
 * When each visit can begin, in units of the day: Map file → `{from, to, fact}` (a visit may begin at unit u when
 * from <= u < to; one with no window: the whole day). A window is `visit.window: {from?, to?, fact?}`, `from` and `to`
 * times of the clock; `fact` names the entry it follows from (somebody's whereabouts, a thing that happens), whose
 * own time gives what `from` and `to` leave out. Going early waits, and the wait is spent.
 */
export function visitWindows(header, facts = []) {
    const clock = clockOf(header) ?? [], day = Number(header.delivery?.day) || 0, byId = new Map(facts.map((f) => [f.id, f]));
    const unit = (t, dflt) => { const i = t == null ? -1 : clock.indexOf(t); return i < 0 ? dflt : i; };
    return new Map((header.files ?? []).filter((f) => f.visit).map((f) => {
        const w = f.visit.window ?? {}, t = byId.get(w.fact)?.time ?? {};
        return [f.id, { from: unit(w.from ?? t.from ?? t.at, 0), to: unit(w.to ?? t.to, day), fact: w.fact ?? null }];
    }));
}

export const walkId = (file, u) => `walk:${file}@${u}`;
export const metId = (file, person, u) => `met:${file}:${person}@${u}`;

/**
 * The entries of the present and the account they are told in (the goer's own eyes): `{facts, accounts}`, both empty
 * when the case names no clock or no visit says what it is. Each fact: `{id, of, attr: 'location', value, time: {from,
 * to}, para (the paragraph of the main story from which the visit is offered), present: {kind: 'walk' | 'met', visit, at}}`.
 */
export function presentEntries(header, caseFacts = []) {
    const clock = clockOf(header), day = Number(header.delivery?.day) || 0, visits = typedVisits(header), windows = visitWindows(header, caseFacts);
    if (!clock || !visits.length) return { facts: [], accounts: [] };
    const facts = [], by = new Map();
    for (const v of visits) for (let u = windows.get(v.file).from; u + v.cost <= day && u < windows.get(v.file).to; u++) {
        const time = { from: clock[u], to: clock[u + v.cost] }, para = v.from;
        const add = (f) => { facts.push(f); by.set(v.of, [...(by.get(v.of) ?? []), f.id]); };
        add({ id: walkId(v.file, u), of: v.of, attr: 'location', value: v.at, time, para, present: { kind: 'walk', visit: v.file, at: u } });
        for (const p of v.with) add({ id: metId(v.file, p, u), of: p, attr: 'location', value: v.at, time, para, present: { kind: 'met', visit: v.file, at: u } });
    }
    const accounts = [...by].map(([who, ids], i) => ({ id: i ? `${WALK_ACCOUNT}.${who}` : WALK_ACCOUNT, label: 'Where I went, and whom I found there', origin: who, how: 'saw', facts: ids }));
    return { facts, accounts };
}

/**
 * The record of one loop: `[{visit, at} | {move, at}]`, from what was done in it in order (`made`: a visit's id, or
 * `{move: <region>}`), what each visit costs (`costOf`) and the unit each can begin from (`fromOf`; going early
 * waits). Each act begins when the one before it ends, a visit not before its window opens. With regions
 * (`travel`: `travelOf`) a move takes its exit's cost; and a visit in another region than the one the loop stands
 * in, with no moves written before it (a loop played before moves were acts; a list of visits alone), has the moves
 * of the cheapest path there put before it.
 */
export function loopActions(made, costOf, fromOf = () => 0, travel = null) {
    let u = 0, here = travel?.start ?? null;
    const out = [];
    for (const x of list(made)) {
        if (x && typeof x === 'object') { out.push({ move: x.move, at: u }); u += travel?.exit(here, x.move)?.cost ?? 0; here = x.move; continue; }
        const r = travel?.regionOf(x) ?? null;
        if (travel && r != null && r !== here) { for (const m of travel.path(here, r)?.moves ?? []) { out.push({ move: m.to, at: u }); u += m.cost; } here = r; }
        const a = { visit: x, at: Math.max(u, fromOf(x)) };
        u = a.at + costOf(x);
        out.push(a);
    }
    return out;
}

/**
 * Regions (findings 204 and 208): `header.travel: {start: <region>, regions: [{id, label, places: [place]}],
 * exits: [{from, to, cost, label?}]}`. A visit is in the region of its place (`act.at`, or a place that one lies
 * within), or the one it names (`visit.region`). A loop begins in `start`. Moving is an act of its own: an exit,
 * one for each direction, with its own cost and, where the case gives one, its own label ("Go to <the region's
 * label>" without); a pair with no exit has no direct way. Null for a case without.
 * `{start, regions, exits, regionOf(visitId), exit(a, b), exitsFrom(a), path(a, b), goLabel(exit)}`.
 */
export function travelOf(header, entities = []) {
    const t = header?.travel;
    if (!t) return null;
    const within = new Map(list(entities).map((e) => [e.id, e.within])), regionOfPlace = new Map(list(t.regions).flatMap((r) => list(r.places).map((p) => [p, r.id])));
    const ofPlace = (p) => { for (let x = p, n = 0; x != null && n < 20; x = within.get(x), n++) if (regionOfPlace.has(x)) return regionOfPlace.get(x); return null; };
    const byVisit = new Map((header.files ?? []).filter((f) => f.visit).map((f) => [f.id, f.visit.region ?? ofPlace(f.visit.act?.at)]));
    const exits = list(t.exits), labelOf = new Map(list(t.regions).map((r) => [r.id, r.label]));
    const regionOf = (id) => byVisit.get(id) ?? null;
    return {
        start: t.start, regions: list(t.regions).map((r) => ({ id: r.id, label: r.label })), exits, regionOf,
        exit: (a, b) => exits.find((e) => e.from === a && e.to === b) ?? null,
        exitsFrom: (a) => exits.filter((e) => e.from === a),
        path: (a, b) => pathBetween({ exits }, a, b),
        goLabel: (e) => e.label ?? `Go to ${labelOf.get(e.to) ?? e.to}`,
    };
}

/** Warnings on a case's regions (for the validator; they fail nothing): a region no exit leaves. */
export function travelWarnings(header) {
    const t = header?.travel;
    return t ? list(t.regions).filter((r) => !list(t.exits).some((e) => e.from === r.id)).map((r) => `travel: no exit leaves ${r.id} (once there, one stays for the rest of the loop)`) : [];
}

/**
 * What is wrong with a case's typed present (for the validator): messages. `entities`: Map id → entity; `times`: the
 * time ids in order (`lt(a, b)`).
 */
export function presentErrors(header, entityById, timeById, lt, facts = []) {
    const out = [], clock = clockOf(header), day = Number(header.delivery?.day) || 0, visits = typedVisits(header), windows = visitWindows(header, facts);
    const factIds = new Set(facts.map((f) => f.id));
    for (const f of (header.files ?? []).filter((x) => x.visit?.window)) {
        const w = f.visit.window, got = windows.get(f.id), cost = f.visit.cost ?? 1;
        if (!clock) { out.push(`visit ${f.id}: a window, and the case names no \`delivery.clock\``); continue; }
        for (const k of ['from', 'to']) if (w[k] != null && !clock.includes(w[k])) out.push(`visit ${f.id}: window.${k}: ${w[k]} is no time of the clock`);
        if (w.fact != null && !factIds.has(w.fact)) out.push(`visit ${f.id}: window.fact: no fact ${w.fact}`);
        if (!(got.from < got.to) || got.from + cost > day) out.push(`visit ${f.id}: its window leaves no unit it can begin at`);
    }
    for (const f of (header.files ?? []).filter((x) => x.visit?.after_from != null)) {
        if (!factIds.has(f.visit.after_from)) out.push(`visit ${f.id}: after_from: no fact ${f.visit.after_from}`);
        if (!(f.visit.after ?? []).length && !list(f.visit.needs?.caused).length) out.push(`visit ${f.id}: after_from, and no \`after\` or \`needs.caused\``);
    }
    // Regions (finding 204): the start is a region, every visit has one, and a cost is a whole number of units.
    if (header.travel) {
        const t = header.travel, ids = new Set(list(t.regions).map((r) => r.id)), tr = travelOf(header, [...entityById.values()]);
        if (!ids.has(t.start)) out.push(`travel.start: ${t.start} is no region`);
        for (const r of list(t.regions)) { if (!r.id || !r.label) out.push(`travel.regions: each has an id and a label (${JSON.stringify(r)})`); for (const p of list(r.places)) if (!entityById.has(p)) out.push(`travel.regions: ${r.id}: no entity ${p}`); }
        if (t.between != null || t.cost != null) out.push('travel: `between` and `cost` are no more: list `exits`, one for each direction ({from, to, cost, label?})');
        const seenExit = new Set();
        for (const e of list(t.exits)) {
            const k = `${e.from}>${e.to}`;
            if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to || !Number.isInteger(e.cost) || e.cost < 1 || (e.label != null && (typeof e.label !== 'string' || !e.label))) out.push(`travel.exits: ${JSON.stringify(e)} (two regions, not one; a cost of 1 or more; a label, if any, of words)`);
            if (seenExit.has(k)) out.push(`travel.exits: ${k} is listed twice`);
            seenExit.add(k);
        }
        for (const f of (header.files ?? []).filter((x) => x.visit)) { const r = tr.regionOf(f.id); if (ids.has(r) && ids.has(t.start) && !tr.path(t.start, r)) out.push(`visit ${f.id}: no way to its region (${r}) from the start (${t.start})`); }
        for (const f of (header.files ?? []).filter((x) => x.visit)) if (!ids.has(tr.regionOf(f.id))) out.push(`visit ${f.id}: it is in no region (its place, or \`visit.region\`)`);
    }
    // Effects (finding 201): `header.effects: [{id, label}]`; a visit `causes` some, `needs.caused` some, `shuts` visits.
    {
        const effects = new Set(list(header.effects).map((e) => e.id)), vs = (header.files ?? []).filter((x) => x.visit), ids = new Set(vs.map((f) => f.id));
        for (const e of list(header.effects)) if (!e.id || !e.label) out.push(`effects: each has an id and a label (${JSON.stringify(e)})`);
        for (const f of vs) {
            for (const e of list(f.visit.causes)) if (!effects.has(e)) out.push(`visit ${f.id}: causes: no effect ${e}`);
            for (const e of list(f.visit.needs?.caused)) {
                if (!effects.has(e)) out.push(`visit ${f.id}: needs.caused: no effect ${e}`);
                else if (!vs.some((g) => g.id !== f.id && list(g.visit.causes).includes(e))) out.push(`visit ${f.id}: needs.caused: no other visit causes ${e}`);
            }
            for (const s of list(f.visit.shuts)) if (!ids.has(s) || s === f.id) out.push(`visit ${f.id}: shuts: ${s} is no other visit`);
        }
        for (const e of effects) if (!vs.some((f) => list(f.visit.causes).includes(e))) out.push(`effects: no visit causes ${e}`);
    }
    if (header.delivery?.box != null && header.delivery.box !== 'learnt') out.push(`delivery.box: ${header.delivery.box} (only "learnt")`);
    if (header.delivery?.clock != null && !clock) out.push('delivery.clock: a list of time ids');
    if (clock) {
        if (clock.length !== day + 1) out.push(`delivery.clock: ${clock.length} times for a day of ${day} (one more than its units)`);
        clock.forEach((t, i) => {
            if (!timeById.has(t)) out.push(`delivery.clock: no time ${t}`);
            else if (i && timeById.has(clock[i - 1]) && !lt(clock[i - 1], t)) out.push(`delivery.clock: ${t} is not after ${clock[i - 1]}`);
        });
    }
    // A fact "at the visit" is of a visit's paper, in a case with a clock.
    const visitFiles = new Set((header.files ?? []).filter((f) => f.visit).map((f) => f.id));
    for (const f of facts.filter((x) => x.at_visit)) {
        const ref = String(f.given_at ?? f.para), file = ref.includes(':') ? ref.split(':')[0] : null;
        if (!clock) out.push(`${f.id}: at_visit, and the case names no \`delivery.clock\``);
        else if (!visitFiles.has(file)) out.push(`${f.id}: at_visit, and its paragraph (${ref}) is of no visit's paper`);
    }
    if (visits.length && !clock) out.push('a visit says what it is (`act`), and the case names no `delivery.clock` to date it by');
    const where = new Map();
    // One place within the other (a yard of a house) is one place to be found at.
    const up = (id) => { const out = []; for (let x = id; x != null && !out.includes(x); x = entityById.get(x)?.within) out.push(x); return out; };
    const nested = (a, b) => up(a).includes(b) || up(b).includes(a);
    for (const v of visits) {
        if (!entityById.has(v.of)) out.push(`visit ${v.file}: act.of: no entity ${v.of}`);
        if (entityById.get(v.at)?.kind !== 'place') out.push(`visit ${v.file}: act.at: ${v.at} is no place`);
        for (const p of v.with) {
            if (entityById.get(p)?.kind !== 'person') out.push(`visit ${v.file}: act.with: ${p} is no person`);
            // Nobody but the goer acts differently from loop to loop, and a visit can be made at any hour: so one
            // found at two places would be at both at once.
            // (Where the two visits' hours cannot meet, by their windows, they can.)
            const span = { from: windows.get(v.file).from, to: Math.min(day, windows.get(v.file).to - 1 + v.cost) };
            for (const o of where.get(p) ?? []) if (!nested(o.at, v.at) && o.from < span.to && span.from < o.to) out.push(`visit ${v.file}: ${p} is found at ${v.at} and, by visit ${o.file} at hours that can meet, at ${o.at}`);
            where.set(p, [...(where.get(p) ?? []), { file: v.file, at: v.at, ...span }]);
        }
    }
    return out;
}
