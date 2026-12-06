// Hints for Watson's timeline: on request, the next thing a careful reader would do, from wherever the player is
// (the user's rulings, 2026-11-05). Each press of Hint goes a rung further on the same thing: where to look, the
// reasoning (the path's `why`), the move itself with Do it (made through the page, ui/world-moves.js). After a press
// the button waits (Settings: the wait between hints, 30 seconds by default, or none).
//
// What a hint is about, in this order:
//  (a) a mark on a question the path settles, wrong by now: a wrong answer circled, a right one crossed out (only once
//      the path has its reason: its crossing, or its right circle, at or before the paragraph read to);
//  (b) a distrust the path does not make: a link or a person set to unlikely or ruled out, unless it keeps only false things off
//      the timeline (a false statement's own link, or any other link of a false chain: as good as the path's);
//  (c) the next move of the path not made, that the page allows now (tried and taken back, engine and page alike),
//      those for the soonest answer given away first (with papers earned by solving questions, only the moves of a
//      question open now); a circle or a crossing counts as done once the question has a
//      right answer circled (any right one: the light as well as the noise);
//      Where the answers are marked from the evidence (the page's default) a mark is the page's to make, not the
//      player's: no hint is ever to circle or cross out there, in (a) or in (c). The links bring the answer; a cross
//      the evidence does not make is the reader's own judgement, which that mode has no place for;
//  (d) nothing: read on.
// A move is offered from its `hint_at` (or `at`): never before the page can support it.

import { $, esc, LEVELS, Failed, makeMover, allowedNow, made, onOf, VIEWS, DAY_MOVES, nextRead } from './world-moves.js';

import { CASE } from './world-case.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRUST_VERB = { confirmed: 'Trust as confirmed', likely: 'Trust as likely', uncertain: 'Leave as uncertain', unlikely: 'Distrust as unlikely', 'ruled out': 'Distrust as ruled out' };

/**
 * `api` (ui/world.js): para(), last, question(id), qListed(id), byEvidence(id), isRight(id, pick), statementFalse(id), name(id),
 * setTrust({link | person}, level), view() and restore(view), wait() (seconds between hints).
 */
export async function makeHints({ store, api }) {
    const box = $('#hint-news'), button = $('#hint');
    // A case with no true path (world/path.json is optional) has no hints and no autoplay: their buttons go.
    const path = await fetch(`${CASE}/world/path.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!path) { for (const id of ['#hint', '#autoplay-open']) { const el = $(id); if (el) el.hidden = true; } return; }
    const moves = path.moves.map((m, i) => ({ ...m, i }));
    const h = { key: null, rung: 0, target: null, until: 0, timer: null };
    const saved = () => { try { return JSON.parse(localStorage.getItem(store) ?? '{}'); } catch { return {}; } };

    // The path's right circle on a question (not tried and crossed out), and its crossing of a pick.
    const crossOf = (q, pick) => moves.find((m) => m.do === 'cross' && m.q === q && m.pick === pick);
    const rightOf = (q) => moves.find((m) => m.do === 'circle' && m.q === q && !crossOf(q, m.pick));
    const tried = (m) => m.do === 'circle' && !!crossOf(m.q, m.pick);
    const from = (m) => m.hint_at ?? m.at;
    const rightCircled = (q, save) => Object.entries(save.marks?.[q] ?? {}).some(([p, v]) => v === 'circled' && api.isRight(q, p));
    const distrustedByPath = (key) => moves.some((m) => m.do === 'trust' && (m.link === key || m.person === key) && api.seenAll(m.at));

    function target() {
        const save = saved(), P = save.para ?? 1;
        // (a) a wrong mark on a question the path settles; only one on an answer the page lists now (reading back
        // can leave a mark on an answer not yet offered, which cannot be clicked).
        const view = api.view();
        // Moves tried here are taken back: nothing they would complete is judged solved meanwhile (window.__trying).
        const trial = (m) => { window.__trying?.(true); try { return allowedNow(m, store); } finally { window.__trying?.(false); } };
        const listed = (q, pick) => { try { return trial({ do: 'cross', q, pick }); } finally { api.restore(view); } };
        for (const q of [...new Set(moves.filter((m) => m.q).map((m) => m.q))]) {
            if (!api.qListed(q) || api.byEvidence(q)) continue;   // marked from the evidence: its marks are the page's, not the player's
            const right = rightOf(q);
            for (const [pick, v] of Object.entries(save.marks?.[q] ?? {})) {
                if (!(v === 'circled' && !api.isRight(q, pick)) && !(v === 'crossed' && api.isRight(q, pick))) continue;
                if (!listed(q, pick)) continue;
                if (v === 'circled' && !api.isRight(q, pick)) {
                    const cross = crossOf(q, pick);
                    if (cross && api.seenAll(cross.at)) return { kind: 'unmark', q, pick, why: cross.why, fix: { do: 'cross', q, pick } };
                    if (right && api.seenAll(from(right))) return { kind: 'unmark', q, pick, why: right.why, fix: { do: 'clear', q, pick } };
                }
                if (v === 'crossed' && api.isRight(q, pick) && right && api.seenAll(from(right))) return { kind: 'uncross', q, pick, why: right.why, fix: { do: 'circle', q, pick } };
            }
        }
        // (b) a distrust the path does not make.
        for (const [key, level] of Object.entries(save.trust?.links ?? {})) {
            if (level > LEVELS.unlikely || distrustedByPath(key)) continue;
            if (key.startsWith('stmt:') && api.statementFalse(key.slice(5))) continue;
            if (key.startsWith('hyp:')) continue;   // a mark's own link: the marks are (a)'s
            if (api.distrustEffect({ link: key }).harmless) continue;   // it takes off only what is false: as good as the path's
            return { kind: 'trust', link: key };
        }
        for (const [person, level] of Object.entries(save.trust?.people ?? {})) if (level <= LEVELS.unlikely && !distrustedByPath(person) && !api.distrustEffect({ person }).harmless) return { kind: 'trust', person };
        // (c) the next move of the path that the page allows now.
        const deadline = (m) => Math.min(...(m.for_q ?? []).map((q) => api.question(q)?.answer_given_at).filter((g) => g > P), Infinity);
        // A distrust of the path counts as made when every false statement it lowers is held unlikely or ruled out
        // already: the player has lowered the same false things by another link of the chain.
        // A raising counts as made when the entry it is for counts already (the player raised its paper or its person).
        const done = (m) => m.do === 'trust' && (LEVELS[m.level] <= LEVELS.unlikely ? api.lowered(m.link ? { link: m.link } : { person: m.person }) : api.countsNow(m.on));
        // Papers earned by solving questions: only the moves of a question open now (its papers come, what it rests on solved).
        const forOpen = (m) => !api.earned || !(m.for_q ?? []).length || m.for_q.some((q) => api.open(q));
        // The present (a visit, the day's end) goes in the path's order: a day is not ended before its visits are made.
        const inTurn = (m) => !DAY_MOVES.has(m.do) || !moves.some((x) => DAY_MOVES.has(x.do) && x.i < m.i && !made(x, save));
        const open = moves.filter((m) => !VIEWS.has(m.do) && forOpen(m) && inTurn(m) && api.seenAll(from(m)) && !tried(m) && !made(m, save) && !done(m)
            && !((m.do === 'circle' || m.do === 'cross') && (rightCircled(m.q, save) || api.byEvidence(m.q))))
            .sort((a, b) => deadline(a) - deadline(b) || a.i - b.i);
        if (open.length) {
            try { for (const m of open) if (trial(m)) return { kind: 'move', m }; } finally { api.restore(view); }
        }
        // Nothing of the path is left to do, and the gate still holds: what it lacks is on its notice (evidence that
        // went when an entry left the timeline, or an answer the path does not make).
        // In a case with files: the next move of the path not yet readable says which paper to read on in.
        const files = api.files();
        if (files.length) {
            const readTo = (id) => api.readTo(id);
            const waiting = moves.find((m) => !VIEWS.has(m.do) && forOpen(m) && !made(m, save) && !tried(m) && !api.seenAll(from(m)));
            const story = waiting ? nextRead(from(waiting), files, readTo) : null;
            const f = files.find((x) => x.id === story);
            if (f) return { kind: 'read', story, why: `Read on in “${f.title}”.`, title: f.title };
        }
        if (P < api.last && api.gateHolds()) return { kind: 'read', why: 'The story waits at the gate: its notice says which question still lacks its evidence or its answer. Look at what you have linked to it, and whether each entry is still on the timeline.' };
        return { kind: P >= api.last ? 'done' : 'read', ...(files.length ? { story: 'main', why: 'Nothing more to do for now: read on in the story.' } : {}) };
    }

    // ---------- the words ----------
    const entry = (id) => {
        if (!id) return '';
        if (/^(hyp|pre):/.test(id)) {
            const [q, pick] = id.slice(4).split('=');
            return pick ? `your answer “${pickName(q, pick)}” to “${api.question(q)?.label}”` : `what your answer to “${api.question(q)?.label}” takes for granted`;
        }
        // The entry's phrase alone where the line has one: the line also carries its reference, its loop and, while
        // linking, a "+ relevant" button, none of them part of its name.
        const line = $(`#timeline [data-fact="${esc(id)}"]`);
        return `“${((line?.querySelector('.ph') ?? line)?.textContent ?? id).replace(/\s+/g, ' ').replace(/\s*⚙?\s*¶\d+\s*$/, '').trim()}”`;
    };
    const pickName = (q, pick) => api.name(pick) ?? pick;
    // "Look at …": the thing named is a link that selects it, as a click on it anywhere on the page does. A rung is
    // plain text, or {html} where it carries such a link.
    const H = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const a = (attr, id, text) => `<a class="link" data-${attr}="${H(id)}">${H(text)}</a>`;
    const qLink = (q) => a('q', q, qName(q));
    const entryLink = (id) => (!id ? '' : /^(hyp|pre):/.test(id) ? a('q', id.slice(4).split('=')[0], entry(id)) : a('fact', id, entry(id)));
    const look = (html, again = false) => ({ html: `Look ${again ? 'again ' : ''}at ${html}.` });
    const qName = (q) => `“${api.question(q)?.label ?? q}”`;
    // A link to one question is not a link to another: said where the entry is linked already, to something else.
    const linkedElsewhere = (m) => {
        const others = (saved().links ?? []).filter((l) => l.entry === m.entry && l.q !== m.q && api.question(l.q)).map((l) => qName(l.q));
        return others.length ? ` It is linked to ${others.join(' and ')} already: that is another link, and this one is still to make.` : '';
    };
    function rungs(t) {
        switch (t.kind) {
            case 'read': return [t.title && t.story ? { html: `Read on in ${a('story', t.story, `“${t.title}”`)}.` } : t.why ?? 'Nothing more to do for now: read on.'];
            case 'done': return ['The story is over, and nothing is left to do.'];
            case 'unmark': return [look(qLink(t.q), true), t.why, t.fix.do === 'cross' ? `Cross out “${pickName(t.q, t.pick)}”.` : `Take your circle off “${pickName(t.q, t.pick)}”.`];
            case 'uncross': return [look(qLink(t.q), true), t.why, `Circle “${pickName(t.q, t.pick)}”.`];
            case 'trust': return [{ html: `Look at your trust in ${t.link ? (t.link.startsWith('stmt:') ? entryLink(t.link.slice(5)) : H(api.linkName(t.link))) : a('ent', t.person, api.name(t.person))}.` },
                'Distrusting it takes away more than what is false: some of what came that way is true, and the timeline needs it.',
                'Take that setting back.'];
            case 'move': {
                const m = t.m;
                const where = m.do === 'circle' || m.do === 'cross' ? look(qLink(m.q))
                    : DAY_MOVES.has(m.do) ? 'Look at the day, under the story.'
                    : m.do === 'hold' ? 'Look at the likely clashes.'
                    : m.do === 'way' || m.do === 'got' ? 'Look at the ways in.'
                    : m.do === 'route' ? 'Look at the route.'
                    : m.do === 'link' && m.entry === 'route' ? 'Look at your route.'
                    : look(entryLink(onOf(m)));
                const what = m.do === 'circle' ? `Circle “${pickName(m.q, m.pick)}”.`
                    : m.do === 'cross' ? `Cross out “${pickName(m.q, m.pick)}”.`
                    : m.do === 'trust' ? `${TRUST_VERB[m.level] ?? 'Set your trust'}: ${m.person ? `everything ${api.name(m.person)} says` : m.link.startsWith('stmt:') ? 'this statement itself (its own trust, above its chains)' : `everything that came by this link of its chain, ${api.linkName(m.link)}`}.`
                    : m.do === 's' ? `Read its own words, and point out what they speak of: ${entry(m.to)}.`
                    : m.do === 'a' ? `Point out that it changed: against ${entry(m.b)}.`
                    : m.do === 'b' ? 'Point out what it needs and what it does.'
                    : m.do === 'm' ? `Point out that something is missing here: at ${api.timeName?.(m.time) ?? m.time}.`
                    : m.do === 'c' ? `Ask “What is this for?”: for ${entry(m.for)}.`
                    : m.do === 'hold' ? 'You hold both: set it aside.'
                    : m.do === 'way' ? `Mark ${api.name(m.way.split('|')[0]) ?? m.way.split('|')[0]} ${m.mark} to ${m.way.split('|')[1] === 'person' ? 'a person' : 'something small'}.`
                    : m.do === 'got' ? `Point out that something got through: ${entry(m.of)}.`
                    : m.do === 'route' ? `Add ${api.name(m.node) ?? m.node} to the route.`
                    : m.do === 'visit' ? `Go: ${api.files().find((f) => f.id === m.file)?.visit ?? m.file}.`
                    : m.do === 'day' ? 'End the day: the same morning begins again, and what you know is kept.'
                    : m.do === 'link' ? `Point it out under “Relevant to…”: ${qName(m.q)}.${linkedElsewhere(m)}` : 'Make the move.';
                return [where, m.why, what];
            }
            default: return [];
        }
    }

    // ---------- the notice and the button ----------
    function draw() {
        if (!h.target) { box.hidden = true; return; }
        const rs = rungs(h.target);
        const shown = rs.slice(0, h.rung);
        const last = h.rung >= rs.length;
        const canDo = last && h.target.kind !== 'done';
        box.hidden = false;
        box.innerHTML = `<p><b>Hint</b></p><ol class="hint-rungs">${shown.map((r) => `<li>${r?.html ?? H(r ?? '')}</li>`).join('')}</ol>
          <p>${!last ? '<button type="button" class="quiet" data-hint-more>More</button> ' : ''}${canDo ? '<button type="button" data-hint-do>Do it</button> ' : ''}<button type="button" class="quiet" data-hint-close>Close</button></p>`;
        if (!last) box.querySelector('[data-hint-more]').disabled = Date.now() < h.until;
    }
    function tick() {
        const left = Math.ceil((h.until - Date.now()) / 1000);
        button.disabled = left > 0;
        button.textContent = left > 0 ? `Hint (${left})` : 'Hint';
        const more = box.querySelector('[data-hint-more]');
        if (more) more.disabled = left > 0;
        if (left <= 0) { clearInterval(h.timer); h.timer = null; }
    }
    function press() {
        if (Date.now() < h.until) return;
        const t = target();
        const key = JSON.stringify(t.m ? { kind: t.kind, i: t.m.i } : t);
        if (key === h.key && !box.hidden) h.rung = Math.min(rungs(t).length, h.rung + 1);
        else { h.key = key; h.rung = 1; }
        h.target = t;
        // Reading on is no step to hold back: a hint to read on shows whole, and starts no wait.
        if (t.kind === 'read' || t.kind === 'done') h.rung = rungs(t).length;
        else if (api.wait() > 0) { h.until = Date.now() + api.wait() * 1000; if (!h.timer) h.timer = setInterval(tick, 250); tick(); }
        draw();
    }
    async function doIt({ fast = false } = {}) {
        const t = h.target;
        if (!t) return;
        box.querySelector('[data-hint-do]')?.setAttribute('disabled', '');
        const cursor = document.createElement('div');
        cursor.className = 'autoplay-cursor';
        cursor.innerHTML = '<svg viewBox="0 0 16 22" width="16" height="22" aria-hidden="true"><path d="M1 1 L1 17 L5 13 L8 20 L11 19 L8 12 L14 12 Z" /></svg>';
        if (!fast) document.body.append(cursor);
        const mover = makeMover({ store, fast, factor: () => (fast ? 0 : 2), cursor: fast ? null : cursor });
        try {
            if (t.kind === 'read') { if (!(await mover.readOne(t.story ?? 'main'))) throw new Failed('the story could not be read on'); }
            else if (t.kind === 'trust') api.setTrust(t.link ? { link: t.link } : { person: t.person }, LEVELS.uncertain);
            else if (t.kind === 'move') await mover.play(t.m);
            else if (t.fix.do === 'clear') {
                // Circled → crossed → uncertain: crossed out, then one click more takes the mark off.
                await mover.play({ do: 'cross', q: t.q, pick: t.pick });
                await mover.press(`#q-box [data-mark-q="${esc(t.q)}"][data-mark-pick="${esc(t.pick)}"]`);
                if (saved().marks?.[t.q]?.[t.pick]) throw new Failed('the mark did not come off');
            } else await mover.play({ do: t.fix.do, q: t.q, pick: t.pick });
            h.target = null; h.key = null;
            box.hidden = true;
        } catch (e) {
            box.insertAdjacentHTML('beforeend', `<p class="small bad">It could not be done: ${e instanceof Failed ? e.message : String(e)}.</p>`);
        } finally {
            if (!fast) { await sleep(400); cursor.remove(); }
        }
    }
    button.addEventListener('click', press);
    document.addEventListener('click', (e) => {
        if (e.target.closest('[data-hint-more], [data-hint]')) press();
        else if (e.target.closest('[data-hint-do]')) doIt();
        else if (e.target.closest('[data-hint-close]')) { box.hidden = true; h.key = null; }
    });
    // For the check (scripts/world-hints-check.mjs): the hint now, as words, without pressing.
    window.__hint = { target: () => { const t = target(); return { kind: t.kind, i: t.m?.i ?? null, rungs: rungs(t).map((r) => (r?.html ? r.html.replace(/<[^>]+>/g, '') : r)) }; }, press, doIt, state: () => ({ rung: h.rung, kind: h.target?.kind ?? null, until: h.until }) };
    return { press, doIt };
}
