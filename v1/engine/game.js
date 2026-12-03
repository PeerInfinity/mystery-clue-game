// Player state and the game's questions, on top of a case model (caseModel.js + story.js).
//
// Reading: the story advances one paragraph at a time. Holmes's actions happen as the text reaches them. With
//   the 'wait' pace, a paragraph where Holmes acts on (or announces) a deduction cannot be read until the
//   player holds the inferences that deduction needs.
// Collecting: in Trivial, Easy and Medium, every card mentioned in a paragraph is collected as it is read. In
//   Hard, a card is collected only when the player clicks the text that mentions it.
// Inferences: reasoning that connects clues. The player builds them from cards (propose), hears characters
//   state them (Holmes's where the story tells his step), or, in Trivial, is given them. Held inferences count
//   like trusted clues until doubted.
// Connecting: every visible slot has candidates.
//   Trivial: the game settles questions itself.
//   Easy: every answer listed, the ones the held clues and inferences rule out greyed; plain pencil cross-outs.
//   Medium: every answer listed; a cross-out is checked against everything held and trusted.
//   Hard: the player proposes candidates first (only their type is checked); cross-outs are checked.
// Background facts (rule cards) sit on the entity cards they belong to and arrive with them.
// Scoring: Holmes's steps are the annotated reading's thoughts (engine/steps.js); one the player makes by their own
//   reasoning before the paragraph where Holmes states it scores (thoughtScores, score).

import { activeConstraints, trustedClaim, instantiateRule, addDynamic, removeDynamic, openState, closeState, openSplit, closeSplit, knowsName, namedExceptions, exceptionFormula } from './caseModel.js';
import { evaluate, render, slotsOf } from './logic.js';
import * as TL from './timeline.js';
import { OverBudget } from './solver.js';
import { READER_KINDS, lackingRules } from './readers.js';
import { madeRows } from './hints.js';

/** Holmes's steps' needs (Game.stepNeeds), per problem. */
const STEP_NEEDS = new WeakMap();

// Difficulty is a set of OPTIONS; the four difficulties are presets of them, and any other mix is CUSTOM.
// TRIVIAL: the game works out what the held clues allow and settles questions itself; the player reads and
// watches. EASY: every answer is listed and the ones the player's clues rule out are greyed; plain pencil
// cross-outs. MEDIUM: every answer listed; a cross-out must follow from what the player holds. HARD: cards are
// collected by clicking the text, the player proposes the answers, and names what each inference is about.
export const TRIVIAL = 'trivial';
export const EASY = 'easy';
export const MEDIUM = 'medium';
export const HARD = 'hard';
export const CUSTOM = 'custom';
export const DIFFICULTIES = [TRIVIAL, EASY, MEDIUM, HARD];
/** Why a clue may be doubted, beyond mistaken and lying (recorded; their logic is the exceptions'). */
export const DOUBT_REASONS = ['could-not-see', 'inference-as-fact', 'hearsay', 'neutral', 'two-stories'];
// Why a hypothesis is dropped: the game checks each where it can, and never refuses one.
export const DROP_REASONS = ['out-explained', 'more-hands', 'cost', 'card'];
// A check the player plans before Holmes makes it (Q1–Q2): a template whose fields are filled
// with things the player holds, and the results it can have (what a sealed check may expect).
export const CHECK_TEMPLATES = {
    look: { fields: ['thing', 'place'], outcomes: ['found', 'not-found'] },
    ask: { fields: ['person', 'about'], outcomes: ['yes', 'no'] },
    show: { fields: ['thing', 'to'], outcomes: ['yes', 'no'] },
    compare: { fields: ['thing', 'with'], outcomes: ['matches', 'differs'] },
};
// The questions of the annotated reading (a QUESTION thought's `asks`): fixed words around one or two cards, each of
// the kinds listed (an entity's kind, or 'events'). The page once let the player pose them; since 2026-11-02 the player
// writes a note on the card instead (Game.setCardNote), and the careful reader's question is written as that note.
const THINGS = ['person', 'animal', 'object', 'document'];
export const QUESTION_TEMPLATES = {
    'event-who': { text: 'Who was behind “{0}”?', cards: [['events']] },
    'event-where': { text: 'Where did “{0}” happen?', cards: [['events']] },
    'event-when': { text: 'When did “{0}” happen?', cards: [['events']] },
    'event-why': { text: 'Why did “{0}” happen?', cards: [['events']] },
    'where-is': { text: 'Where is {0}?', cards: [THINGS] },
    whose: { text: 'Whose is {0}?', cards: [['object', 'document', 'animal']] },
    'who-is': { text: 'Who really is {0}?', cards: [['person', 'animal']] },
    'why-person': { text: 'Why would {0} do it?', cards: [['person']] },
    'who-had': { text: 'Who had {0}?', cards: [['object', 'document']] },
    reach: { text: 'Who could get at {0}?', cards: [['object', 'document', 'animal']] },
    'where-during': { text: 'Where was {0} during “{1}”?', cards: [THINGS, ['events']] },
    'how-left': { text: 'How did {0} leave {1}?', cards: [THINGS, ['place']] },
    'not-here': { text: 'What could not be done at {0}?', cards: [['place']] },
};
// Trivial's pace: settle each answer when Holmes reaches it in the story, or as soon as the held clues allow.
export const AUTO_HOLMES = 'holmes';
export const AUTO_LOGIC = 'logic';
export const FREE = 'free';
export const WAIT = 'wait';
// Incremental mode's pace (Hard only): the story waits before the deadline of every row that can score, and before
// every paragraph where a move it needs is lost, until the player has made it (`waits`: engine/incremental.js,
// cases/<case>/incremental.json). The maximum is mandatory.
export const INCREMENTAL = 'incremental';
// When background facts become available: all at once, where the story first touches each one's subject, or
// when the player asks about a card they hold.
export const BG_START = 'start';
export const BG_RELEVANT = 'relevant';
export const BG_ASK = 'ask';
// Building an inference: are its background premises connected like its clues, or only needed in hand?
export const INF_IMPLICIT = 'implicit';
export const INF_CONNECT = 'connect';
// The difficulty options, each with its values (the first is the easiest).
//   solver      who works out the answers: the game (Trivial) or the player
//   cards       dealt as the story mentions them, or collected by clicking the words
//   answers     every possible answer listed, or the player proposes them
//   crossOut    pencil: anything can be crossed out; checked: only what the player's clues rule out
//   greying     grey the answers the player's clues rule out, and offer "Could it fit?" (and theory checks)
//   clashes     list the clashes among the player's clues on the Questions tab
//   hints       count the inferences left to build, and name where a waiting deduction starts; `story` also
//               shows the story's own signals (Holmes's interest)
//   kind        building an inference: the player names what its conclusion is about
//   connect     building an inference: background facts needed in hand, or connected like clues
//   background  when background facts arrive (BG_*)
//   irrelevant  how many of the cards the solution has no use for are shown at all
//   supplied    the background facts the reader lacks: offered like the rest (marked), or withheld until the story
//               states them
//   leads       how many leads may be under investigation at a time (incremental mode: no cap; its clock instead)
//   reader      who the player is as a reader (engine/readers.js): not part of the difficulty
export const OPTIONS = {
    solver: ['game', 'player'],
    cards: ['dealt', 'collect'],
    answers: ['listed', 'propose'],
    crossOut: ['pencil', 'checked'],
    greying: ['on', 'off'],
    clashes: ['on', 'off'],
    weigh: ['names', 'counts', 'asked'],
    hints: ['story', 'on', 'off'],
    kind: ['off', 'on'],
    connect: [INF_IMPLICIT, INF_CONNECT],
    background: [BG_START, BG_RELEVANT, BG_ASK],
    irrelevant: ['none', 'few', 'half', 'most', 'all'],
    supplied: ['offered', 'withheld'],
    leads: ['16', '12', '8'],
    reader: READER_KINDS,
};
// The options that say who the player is, not how hard the game is: kept when the difficulty changes.
export const READER_OPTIONS = ['reader'];
// The options that only mean something while the player works out the answers.
// What a clash sets aside first (Game.#clashWeight): the classes, lightest first, and within the
// clues, how a clue was told (anything else, seen, found or written, weighs most).
export const CLASH_CLASSES = ['others-inference', 'heuristic', 'statement', 'inference'];
const CLASH_TOLD = { testimony: 0, inference: 0, report: 1, admission: 2 };
// A clue in a scenario's cost, by how it was told (the second key of a statement's weight).
const COST_TOLD = ['testimony', 'report', 'admission', 'seen'];
export const PLAYER_OPTIONS = ['answers', 'crossOut', 'greying', 'clashes', 'weigh', 'hints', 'kind', 'connect', 'leads'];
const IRRELEVANT_SHARE = { none: 0, few: 0.25, half: 0.5, most: 0.75, all: 1 };
export const PRESETS = {
    trivial: { solver: 'game', cards: 'dealt', answers: 'listed', crossOut: 'pencil', greying: 'on', clashes: 'on', weigh: 'names', hints: 'story', kind: 'off', connect: INF_IMPLICIT, background: BG_RELEVANT, irrelevant: 'all', supplied: 'offered', leads: '16' },
    easy: { solver: 'player', cards: 'dealt', answers: 'listed', crossOut: 'pencil', greying: 'on', clashes: 'on', weigh: 'names', hints: 'story', kind: 'off', connect: INF_IMPLICIT, background: BG_RELEVANT, irrelevant: 'all', supplied: 'offered', leads: '16' },
    medium: { solver: 'player', cards: 'dealt', answers: 'listed', crossOut: 'checked', greying: 'off', clashes: 'off', weigh: 'counts', hints: 'off', kind: 'off', connect: INF_IMPLICIT, background: BG_ASK, irrelevant: 'all', supplied: 'offered', leads: '12' },
    hard: { solver: 'player', cards: 'collect', answers: 'propose', crossOut: 'checked', greying: 'off', clashes: 'off', weigh: 'asked', hints: 'off', kind: 'on', connect: INF_CONNECT, background: BG_ASK, irrelevant: 'all', supplied: 'offered', leads: '8' },
};
/** The preset these options match, or CUSTOM. With the game solving, the player's options do not count. */
export function presetOf(opts) {
    const applies = (k) => opts.solver === 'player' || !PLAYER_OPTIONS.includes(k);
    return DIFFICULTIES.find((d) => Object.keys(OPTIONS).every((k) => READER_OPTIONS.includes(k) || !applies(k) || PRESETS[d][k] === opts[k])) ?? CUSTOM;
}
/** Options from a preset, with any given ones laid over it (unknown keys and values dropped). */
export function optionsFrom(difficulty, over = {}) {
    const out = { ...PRESETS[DIFFICULTIES.includes(difficulty) ? difficulty : MEDIUM], reader: READER_KINDS[0] };
    for (const [k, v] of Object.entries(over ?? {})) if (OPTIONS[k]?.includes(v)) out[k] = v;
    return out;
}
// What an inference is about, by the facets its conclusion speaks of (Hard asks the player to name it).
export const CONCLUSION_KINDS = { who: 'Who', when: 'When', where: 'Where', what: 'What or with what', why: 'Why', whether: 'Whether it is so' };
const KIND_OF_FACET = {
    agent: 'who', patient: 'who', recipient: 'who', identity: 'who', owner: 'who',
    time: 'when', place: 'where', whereabouts: 'where', object: 'what', instrument: 'what', contents: 'what',
    purpose: 'why', motive: 'why', truth: 'whether', state: 'whether', character: 'whether',
};
/** The version of the saves this code writes and reads; a save of another version is not loaded (the page starts over). */
export const SAVE_VERSION = 9;

export class Game {
    constructor(model, { difficulty = MEDIUM, options = null, pace = FREE, background = null, autoPace = AUTO_HOLMES, connect = null, waits = null, state = null } = {}) {
        this.model = model;
        this.story = model.story;
        this.opts = pace === INCREMENTAL
            ? optionsFrom(HARD, { reader: options?.reader })
            : optionsFrom(difficulty, { ...options, ...(background && { background }), ...(connect && { connect }) });
        this.pace = pace;
        // Incremental mode's waits: paragraph → [wait] (engine/incremental.js).
        this.waits = new Map();
        for (const w of waits ?? []) (this.waits.get(w.para) ?? this.waits.set(w.para, []).get(w.para)).push(w);
        this.autoPace = autoPace;
        this.actions = [...(model.data.actions ?? [])].sort((a, b) => a.order - b.order);
        this.actionById = new Map(this.actions.map((a) => [a.id, a]));
        this.routeById = new Map((model.data.route ?? []).map((r) => [r.id, r]));
        // GIVENS (sudoku's printed digits): a clue that states a slot's value outright fills that slot as soon as
        // the clue is held, while the player trusts it. Never a case question: those the player must prove. Every
        // claim is treated alike here (whether the case knows it to be false must not show).
        const caseQuestions = new Set((model.data.questions ?? []).map((q) => q.slot));
        this.givers = new Map();
        for (const c of model.data.claims ?? []) {
            const asserts = model.cards.get(c.id)?.asserts;
            if (c.derived || !asserts) continue;
            for (const f of asserts.and ?? [asserts]) {
                if (!f.eq || caseQuestions.has(f.eq[0])) continue;
                const [slot, value] = f.eq;
                if (!this.givers.has(slot)) this.givers.set(slot, []);
                this.givers.get(slot).push({ claim: c.id, value });
            }
        }
        this.rulesOn = new Map();
        for (const r of model.data.rules ?? []) {
            for (const e of r.attaches_to ?? []) {
                if (!this.rulesOn.has(e)) this.rulesOn.set(e, []);
                this.rulesOn.get(e).push(r.id);
            }
        }
        // A clue brings the (often unseen) events it speaks of: that is where the open questions live.
        this.claimEvents = new Map();
        for (const c of model.data.claims ?? []) {
            const k = model.constraints.get(`k.${c.id}`);
            if (!k) continue;
            this.claimEvents.set(c.id, this.#spokenOf(k.formula));
        }
        // Trivial at Holmes's pace: what the narrator states outright (any slot, case questions too, never a
        // statement the case knows may be false), and where the story tells each of Holmes's deductions.
        this.statedBy = new Map();
        for (const c of model.data.claims ?? []) {
            const asserts = model.cards.get(c.id)?.asserts;
            if (c.derived || c.truth_slot || !asserts) continue;
            for (const f of asserts.and ?? [asserts]) {
                if (!f.eq) continue;
                if (!this.statedBy.has(f.eq[0])) this.statedBy.set(f.eq[0], []);
                this.statedBy.get(f.eq[0]).push({ claim: c.id, value: f.eq[1] });
            }
        }
        // Scenes start where their first quote is.
        this.sceneStarts = (model.data.scenes ?? []).map((sc) => this.story.find(sc.source?.[0] ?? '')?.para).filter((p) => p !== undefined).sort((a, b) => a - b);
        // Where each background fact becomes relevant: its `relevant_from` line, never before one of its cards.
        // (For this reader, `ruleAt`: see #readerSetup.)
        this.ruleAt = new Map();
        for (const r of model.data.rules ?? []) {
            const held = Math.min(...(r.attaches_to ?? []).map((e) => this.story.firstAt.get(e) ?? Infinity));
            this.ruleAt.set(r.id, Math.max(held, r.relevant_from ? this.#paraOf(r.relevant_from) : -1));
        }
        this.story.stepsBefore(0, model.data); // builds the gate map
        // ---- inferences ----
        this.inferences = model.data.constraints ?? [];
        this.inferenceById = new Map(this.inferences.map((k) => [k.id, k]));
        this.inferencesUsing = new Map();
        for (const k of this.inferences) for (const p of k.premises) {
            if (!this.inferencesUsing.has(p)) this.inferencesUsing.set(p, []);
            this.inferencesUsing.get(p).push(k.id);
        }
        // Where a character states an inference (its `stated` quotes): it arrives there by itself.
        this.statedAt = new Map();
        const stateAt = (para, id, by) => {
            if (para === Infinity || para === undefined) return;
            if (!this.statedAt.has(para)) this.statedAt.set(para, []);
            this.statedAt.get(para).push({ id, by });
        };
        for (const k of this.inferences) for (const st of k.stated ?? []) stateAt(this.#paraOf(st.source[0]), k.id, st.by);
        // Holmes's steps: the inferences each one needs (a fewest set, among those resting on the step's own
        // premises), stated by Holmes where the story tells the step, and what 'wait' waits for.
        // They depend on the case's constraints alone, so they are kept with the problem they were found on (set
        // once complete: a check handed to the solver's worker comes back here to fill it).
        this.stepNeeds = STEP_NEEDS.get(model.problem);
        if (!this.stepNeeds) {
            this.stepNeeds = new Map((model.data.route ?? []).map((step) => [step.id, this.#inferencesFor(step)]));
            STEP_NEEDS.set(model.problem, this.stepNeeds);
        }
        for (const step of model.data.route ?? []) {
            const needs = this.stepNeeds.get(step.id);
            // Only Holmes's own steps are his to state (a thought's inference by Watson or Gregory is not).
            if (step.reasoner !== 'holmes') continue;
            // At the earliest paragraph where the story waits for it (not the first gate found), else where told.
            const gated = [...(this.story.gates ?? [])].filter(([, ids]) => ids.has(step.id)).map(([p]) => p);
            const at = gated.length ? Math.min(...gated) : this.story.anchors.steps.get(step.id);
            for (const id of needs ?? []) stateAt(at, id, 'holmes');
        }
        for (const k of this.inferences) this.claimEvents.set(k.id, this.#spokenOf(model.cards.get(k.id).formula));
        // An inference the game grants by itself waits for the story to deal the events it speaks of, so that it
        // never deals them early, and the entities it speaks of, so that it never names one the player has not
        // met: those cards are watched too.
        this.inferenceWaits = new Map(this.inferences.map((k) => [k.id, this.#spokenOf(model.cards.get(k.id).formula, true)]));
        for (const k of this.inferences) for (const e of this.inferenceWaits.get(k.id)) {
            if (!this.inferencesUsing.has(e)) this.inferencesUsing.set(e, []);
            if (!this.inferencesUsing.get(e).includes(k.id)) this.inferencesUsing.get(e).push(k.id);
        }
        this.dynamicIds = [];
        this.reset();
        if (state) this.load(state);
    }

    /** The preset the options match, or CUSTOM. */
    get difficulty() { return presetOf(this.opts); }
    get background() { return this.opts.background; }
    get connect() { return this.opts.connect; }
    /** The game works out the answers (Trivial). */
    autoSolves() { return this.opts.solver === 'game'; }
    collecting() { return this.opts.cards === 'collect'; }
    proposing() { return this.opts.answers === 'propose' && !this.autoSolves(); }
    /** Player's option `k` is 'on' (always off while the game solves). Hints 'story' are 'on' and more. */
    helps(k) { return !this.autoSolves() && (this.opts[k] === 'on' || (k === 'hints' && this.opts[k] === 'story')); }
    /** The story's own signals are shown (hints 'story'; in Trivial too, which only watches). */
    showsSignals() { return this.opts.hints === 'story'; }

    /** Left out of this game: a card the solution has no use for, beyond the share the player asked to see. */
    isHidden(id) { return this.hidden.has(id); }
    #hideIrrelevant() {
        const share = IRRELEVANT_SHARE[this.opts.irrelevant] ?? 1;
        this.hidden = new Set();
        if (share >= 1 || !this.model.relevant) return;
        for (const id of this.model.cards.keys()) {
            // An absence comes only when the player files it, so it is never left out (a true filing is never refused).
            if (this.model.relevant.has(id) || this.model.cards.get(id).section === 'inferences' || (this.model.cards.get(id).attested ?? []).some((a) => a.files) || this.model.cards.get(id).part_of) continue;
            // The same cards every time (a hash of the id), and a larger share keeps every card a smaller one did.
            let h = 2166136261;
            for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
            // Mixed (the fmix32 finaliser): unmixed, ids that differ only in a last digit fall within about 2% of
            // each other, so a numbered family of cards was nearly always left out or kept as a whole.
            h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
            if ((h >>> 0) / 4294967296 >= share) this.hidden.add(id);
        }
    }

    /**
     * Who the reader is: the rules they lack (`lacking`). Offered, they arrive like any
     * other and are marked as supplied; withheld, they arrive where the story states them, or never, and the 'wait'
     * pace counts them told there (its gates are this game's own).
     */
    #readerSetup() {
        if (!this.baseRuleAt) this.baseRuleAt = this.ruleAt;
        this.lacking = lackingRules(this.model.data.background, this.opts.reader);
        this.ruleAt = new Map(this.baseRuleAt);
        this.withheld = new Set(this.opts.supplied === 'withheld' ? this.lacking.keys() : []);
        for (const r of this.withheld) this.ruleAt.set(r, Math.max(this.baseRuleAt.get(r), this.#toldAt(r) ?? Infinity));
        this.gates = this.withheld.size ? this.story.gatesFor(this.model.data, (r) => this.ruleAt.get(r.id) ?? -1) : this.story.gates;
    }

    /** Where the story itself states a background fact (its `source`), or null. */
    #toldAt(ruleId) {
        const told = Math.min(...(this.model.cards.get(ruleId)?.source ?? []).map((q) => this.#paraOf(q)));
        return Number.isFinite(told) ? told : null;
    }

    reset() {
        this.#readerSetup();
        this.#hideIrrelevant();
        this.read = 1;                  // paragraphs [0, read) have been read; paragraph 0 is the title
        this.seq = 0;                   // discovery counter (the investigation axis)
        this.unlocked = new Map();      // card id → {para, at}
        this.items = new Set(this.model.data.case.starting_items ?? []);
        this.done = [];                 // Holmes's actions the text has reached
        this.told = [];                 // reasoning steps the story revealed before the player made them
        this.marks = new Map();         // slot id → {listed: Set|null, struck: Map value → {cited, used}|{}, proven, circled: Set}
        this.theories = [];
        this.lastSeen = new Map();      // card id → {read, seq} when the player last looked at it
        this.suspected = new Set();     // claim ids the player doubts
        this.doubtKind = new Map();     // claim id → 'mistaken' | 'lying', for a doubt that says how
        this.splitClaims = new Set();   // statements the player split into their parts
        this.doubtReason = new Map();   // claim id → why the player doubts it (recorded, not checked)
        this.asked = [];                // [card id, paragraph] the player asked about (background 'ask')
        this.clashLog = [];             // every clash met (constraint ids), to show the ones a doubt resolved
        this.clashCache = null;
        this.costCache = null;
        this.bearingCache = null;
        this.inferenceHow = new Map();  // inference id → {how: 'built'|'stated'|'auto'|'implicit'|'applied'|'concluded', by?}
        // The player's own cards: applied rules and concluded inferences (format 0.3). Each is a card in the model.
        for (const id of this.dynamicIds ?? []) removeDynamic(this.model, id);
        this.dynamicIds = [];
        // The states the player opened go with their cards.
        for (const slot of this.openedStates ?? []) closeState(this.model, slot);
        this.openedStates = [];
        for (const [w, by] of [...(this.openedSplits ?? [])].reverse()) closeSplit(this.model, w, by);
        this.openedSplits = [];
        this.applied = [];              // [{id, rule, bind, para}]
        this.concluded = [];            // [{id, cited, formula, label, para}]
        this.filed = [];                // [{id, para}] absences the player filed, or Trivial filed for them
        this.important = new Map();     // card id → {para}: the player's own mark "important" (sorts their lists, steers the search; never scored)
        this.investigating = new Map(); // lead id → {para, result?}: the leads under investigation now (incremental: investigated, with what it found)
        this.leadFirst = [];            // lead ids the player put first (incremental mode: the order the investigations take)
        this.leadsSettled = new Map();  // lead id → {at}: leads past Holmes's paragraph; `at` the paragraph its investigation began, or null
        this.drops = new Map();         // drop key → {target, reason, rival, cites, para, held}: hypotheses dropped
        this.raised = new Map();        // 'card#n:exception' → {id, n, rule, exception, status, para}: exceptions raised
        this.seals = [];                // [{id, verb, fields, expect, answer, theory, para, withdrawn}]: checks sealed
        this.setAsideAt = new Map();    // card id → the paragraph the player set it aside at (the page: "unimportant")
        this.cardNotes = new Map();     // card id → {para, text}: the player's note on a card; never read by the game
        this.notes = [];                // [{id, para, at, from, to, text}]: the player's notes on the story; never read by the game
        this.hintLog = [];              // [{para, thought, family, rung, at}]: the hints given; never read by a score
        // Scoring: Holmes's step (a thought) id → the last paragraph read when the player first made it
        // by their own reasoning; checked before each paragraph and on request, after a move of the player's.
        this.madeAt = new Map();
        this.moved = false;
        this.board = TL.emptyBoard(); // the timeline: followed things, pencil marks, splits, events placed (timeline.js)
        if (this.background === BG_START) for (const r of this.model.data.rules ?? []) if (!this.withheld.has(r.id)) this.#unlock(r.id, 0);
        this.#process(0);
    }

    // ---------- persistence ----------
    save() {
        return {
            difficulty: this.difficulty,
            options: { ...this.opts },
            pace: this.pace,
            read: this.read,
            collected: this.collecting() ? [...this.unlocked].map(([id, u]) => [id, u.para]) : null,
            marks: [...this.marks].map(([slot, m]) => [slot, { listed: m.listed ? [...m.listed] : null, struck: [...m.struck], proven: m.proven, circled: [...m.circled] }]),
            theories: this.theories,
            lastSeen: [...this.lastSeen],
            suspected: [...this.suspected],
            doubtKind: [...this.doubtKind],
            doubtReason: [...this.doubtReason],
            split: [...this.splitClaims].map((id) => [id, Math.min(...this.partsOf(id).map((x) => this.unlocked.get(x)?.para ?? Infinity))]),
            autoPace: this.autoPace,
            asked: this.asked,
            clashLog: this.clashLog,
            built: [...this.inferenceHow].filter(([, h]) => h.how === 'built').map(([id]) => [id, this.unlocked.get(id).para]),
            applied: this.applied.map((a) => [a.id, a.rule, a.bind, a.para]),
            concluded: this.concluded.map((c) => [c.id, c.cited, c.formula, c.label, c.para]),
            filed: this.filed.map((f) => [f.id, f.para]),
            important: [...this.important].map(([id, n]) => [id, n.para]),
            investigating: [...this.investigating].map(([id, n]) => [id, n.para, n.result ?? null]),
            leadFirst: this.leadFirst,
            leadsSettled: [...this.leadsSettled].map(([id, n]) => [id, n.at, n.result ?? null]),
            drops: [...this.drops.values()],
            raised: [...this.raised.values()].map((r) => [r.id, r.n, r.exception, r.para, r.status]),
            seals: this.seals,
            setAside: [...this.setAsideAt],
            cardNotes: [...this.cardNotes].map(([id, n]) => [id, n.para, n.text]),
            notes: this.notes.map((n) => [n.id, n.para, n.at, n.from, n.to, n.text]),
            hints: this.hintLog,
            made: [...this.#noteMade()],
            board: this.board,
            openedSplits: this.openedSplits,
            opened: this.openedStates.map((slot) => { const o = this.model.opened.find((x) => x.slot === slot); return [o.thing, o.name, o.window]; }),
            version: SAVE_VERSION,
        };
    }

    load(state) {
        const board = state.board ? structuredClone(state.board) : null;
        if (state.options) this.opts = optionsFrom(MEDIUM, state.options);
        this.pace = state.pace ?? this.pace;
        this.autoPace = state.autoPace ?? this.autoPace;
        this.reset();
        const target = Math.min(state.read ?? 1, this.story.paragraphs.length);
        const asked = [...(state.asked ?? [])].sort((a, b) => a[1] - b[1]);
        const collectedAt = new Map(state.collected ?? []);
        // An inference the player built comes back at the paragraph they built it, before a character can state it
        // further on (a later statement would otherwise take its place: "Holmes drew this inference").
        const built = [...(state.built ?? [])].filter(([id]) => this.inferenceById.has(id)).sort((a, b) => a[1] - b[1]);
        const rebuild = ([id, para]) => { if (this.knows(id)) return; this.#unlock(id, para); this.inferenceHow.set(id, { how: 'built' }); };
        while (this.read < target) {
            this.#readNext();
            while (asked.length && asked[0][1] < this.read) {
                // Hard: the card asked about is collected before it is asked about; the cards collected come back only
                // after the reading, so this one comes back here, from the paragraph it was collected from.
                const id = asked.shift()[0];
                const was = this.collecting() && !this.knows(id) && collectedAt.get(id);
                if (was !== undefined && was !== false) this.#unlock(id, was);
                this.ask(id);
            }
            while (built.length && built[0][1] < this.read) rebuild(built.shift());
        }
        if (this.collecting()) for (const [id, para] of state.collected ?? []) this.#unlock(id, para);
        for (const [id, para] of state.filed ?? []) {
            if (!this.absenceById().has(id)) continue;
            this.#unlock(id, para);
            if (!this.filed.some((f) => f.id === id)) this.filed.push({ id, para });
        }
        for (const b of built) rebuild(b);
        // The splits and states the player opened, before the cards and marks that speak of them.
        for (const [w, by] of state.openedSplits ?? []) {
            try { openSplit(this.model, w, by); this.openedSplits.push([w, by]); } catch (e) { console.warn(`could not reopen the split of ${w} at ${by}: ${e.message}`); }
        }
        for (const [thing, name, w] of state.opened ?? []) {
            try { this.openedStates.push(openState(this.model, thing, name, w)); } catch (e) { console.warn(`could not reopen ${thing} ${name} ${w}: ${e.message}`); }
        }
        // The player's own cards, in the order they were made (applied rules may be cited by conclusions).
        const made = [
            ...(state.applied ?? []).map(([id, rule, bind, para]) => ({ kind: 'applied', id, rule, bind, para })),
            ...(state.concluded ?? []).map(([id, cited, formula, label, para]) => ({ kind: 'concluded', id, cited, formula, label, para })),
        ].sort((a, b) => a.para - b.para || a.id.localeCompare(b.id, undefined, { numeric: true }));
        const renamed = new Map();
        for (const m of made) {
            const id = this.model.cards.has(m.id) ? null : m.id;
            const res = m.kind === 'applied'
                ? this.applyRule(m.rule, m.bind, { id, para: m.para })
                : this.conclude(m.cited.map((c) => renamed.get(c) ?? c), m.formula, { id, label: m.label, para: m.para });
            if (!res.ok) console.warn(`could not restore ${m.id}: ${res.error ?? res.reason ?? 'refused'}`);
            else if (res.id !== m.id) renamed.set(m.id, res.id);
        }
        for (const [slot, m] of state.marks ?? []) {
            if (!this.model.slots.has(slot)) continue;
            this.marks.set(slot, { listed: m.listed ? new Set(m.listed) : null, struck: new Map(m.struck), proven: m.proven, circled: new Set(m.circled ?? []) });
        }
        this.theories = state.theories ?? [];
        this.lastSeen = new Map(state.lastSeen ?? []);
        this.suspected = new Set((state.suspected ?? []).filter((id) => this.model.claimForms.has(id)));
        this.doubtKind = new Map((state.doubtKind ?? []).filter(([id, k]) => this.suspected.has(id) && this.doubtKinds(id).includes(k)));
        this.doubtReason = new Map((state.doubtReason ?? []).filter(([id, r]) => this.suspected.has(id) && DOUBT_REASONS.includes(r)));
        this.clashLog = (state.clashLog ?? []).filter((ids) => ids.every((id) => this.model.constraints.has(id)));
        // The clashes met, in the order met, seed the weighing: clashes() checks them before it searches, so a reload
        // does not search again for what the game already found. Those no longer standing are skipped.
        this.clashCache = this.clashLog.length ? { key: null, list: this.clashLog.map((ids) => ({ ids })) } : null;
        this.costCache = null;
        this.bearingCache = null;
        // Where the player made each step, as saved.
        if (state.made) {
            this.madeAt = new Map(state.made.filter(([id]) => this.routeById.has(id)));
            this.moved = false;
        }
        for (const [id, para] of state.split ?? []) if (this.knows(id) && this.partsOf(id).length) { this.splitClaims.add(id); for (const x of this.partsOf(id)) this.#unlock(x, para); }
        for (const [id, para, text] of state.cardNotes ?? []) if (this.knows(id)) this.cardNotes.set(id, { para, text });
        for (const [id, para] of state.important ?? []) if (this.knows(id)) this.important.set(id, { para });
        // The leads: replaying the reading settled each lead passed with none under investigation; the save says which were.
        for (const [id, at, result] of state.leadsSettled ?? []) if (this.leadById().has(id)) this.leadsSettled.set(id, { at, ...(result && { result }) });
        for (const [id, para, result] of state.investigating ?? []) if (this.leadById().has(id) && !this.leadsSettled.has(id)) this.investigating.set(id, { para, ...(result && { result }) });
        this.leadFirst = (state.leadFirst ?? []).filter((id) => this.leadById().has(id));
        for (const d of state.drops ?? []) if (d?.target && DROP_REASONS.includes(d.reason)) this.drops.set(dropKey(d.target), d);
        for (const [id, n, exception, para, status] of state.raised ?? []) {
            const e = this.knows(id) && this.applicationsOf(id).find((a) => a.n === n)?.exceptions.find((x) => x.id === exception);
            if (!e || (status === 'established' && !this.suspected.has(id))) continue;
            this.raised.set(`${id}#${n}:${exception}`, { id, n, rule: e.rule, exception, status, para });
        }
        for (const x of state.seals ?? []) if (CHECK_TEMPLATES[x?.verb] && Object.values(x.fields ?? {}).every((id) => this.knows(id))) this.seals.push({ ...x });
        for (const [id, para] of state.setAside ?? []) this.setAside(id, para);
        for (const [id, para, at, from, to, text] of state.notes ?? []) this.addNote({ para, at, from, to, text }, id);
        this.hintLog = structuredClone(state.hints ?? []);
        if (board) this.board = { ...TL.emptyBoard(), ...board };
    }

    /**
     * The story's own signals, as far as read (Q3–Q4): Holmes's visible interest (each
     * GENRE·watch-holmes thought: the clause that shows it, and the held cards that clause mentions, never what it
     * implies). Hints only: never scored. Each: {thought, kind: 'watch', para, quote, cards}. (The passages the story
     * points back to, GENRE·re-read, went with the Re-read button.)
     */
    storySignals() {
        const byId = this.thoughtById ?? (this.thoughtById = new Map((this.model.data.thoughts ?? []).map((t) => [t.id, t])));
        const out = [];
        for (const t of this.model.data.thoughts ?? []) {
            if (t.tag !== 'GENRE' || t.para >= this.read || t.subtype !== 'watch-holmes') continue;
            // The clause: the thought's own, else its first premise's that reads the text.
            const quotes = t.reads?.length ? t.reads : (t.from ?? []).map((f) => byId.get(f)).find((x) => x?.reads?.length)?.reads ?? [];
            const cards = [];
            for (const q of quotes) {
                const hit = this.story.find(q);
                if (!hit || hit.para >= this.read) continue;
                for (const sp of this.story.spans[hit.para]) if (sp.start < hit.end && sp.end > hit.start) for (const id of sp.ids) {
                    if (this.knows(id) && !this.hidden.has(id) && ['entities', 'claims', 'events'].includes(this.model.cards.get(id)?.section) && !cards.includes(id)) cards.push(id);
                }
            }
            out.push({ thought: t.id, kind: 'watch', para: t.para, quote: quotes.join(' … '), cards });
        }
        return out;
    }

    // ---------- the reader's housekeeping (Q4–Q5): never checked, never scored ----------
    /**
     * Set a card aside as scenery: it leaves the player's lists, stays held (it still counts as a premise), and the
     * game never says whether it was right to (the answer key is not consulted). Clues, people, things and events.
     */
    setAside(id, para = this.read - 1) {
        if (!this.knows(id) || !['entities', 'events', 'claims'].includes(this.model.cards.get(id)?.section)) return false;
        // The page's two marks, important and unimportant, exclude each other.
        this.important.delete(id);
        if (!this.setAsideAt.has(id)) this.setAsideAt.set(id, para);
        return true;
    }
    /** Put a card set aside back among the rest. */
    putBack(id) { return this.setAsideAt.delete(id); }
    isSetAside(id) { return this.setAsideAt.has(id); }
    /** Cards set aside, in the order they were. */
    setAsideCards() { return [...this.setAsideAt].sort((a, b) => a[1] - b[1]).map(([id]) => id); }

    // ---------- the player's notes on the story ----------
    // The player's paper: a note written at a point of a paragraph read (`at`, an offset in its text), with the words it
    // speaks of highlighted if the player marked them (`from`–`to`), or a highlight with no words written. Saved with
    // the game and cleared by a reset; nothing in the game reads them (N5).
    /** Add a note; `id` only when restoring one (a reload, an undo). {ok, id} or {ok: false, reason}. */
    addNote({ para, at = null, from = null, to = null, text = '' }, id = null) {
        const len = this.story.paragraphs[para]?.display.length;
        if (!Number.isInteger(para) || para < 1 || para >= this.read || len === undefined) return { ok: false, reason: 'a paragraph you have read' };
        const marked = from !== null || to !== null;
        if (marked && !(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from < to && to <= len)) return { ok: false, reason: 'words within the paragraph' };
        at ??= marked ? to : len;
        if (!Number.isInteger(at) || at < 0 || at > len) return { ok: false, reason: 'a point within the paragraph' };
        text = String(text ?? '').trim();
        if (!text && !marked) return { ok: false, reason: 'write something, or mark the words' };
        if (id && this.notes.some((n) => n.id === id)) return { ok: false, reason: 'that note is there already' };
        id ??= `n.${Math.max(0, ...this.notes.map((n) => +n.id.slice(2))) + 1}`;
        const n = { id, para, at, from: marked ? from : null, to: marked ? to : null, text };
        this.notes.push(n);
        return { ok: true, id };
    }
    /** Rewrite a note's words; with none left, a highlight stays as one, a bare note goes. */
    editNote(id, text) {
        const n = this.notes.find((x) => x.id === id);
        if (!n) return { ok: false, reason: 'no such note' };
        text = String(text ?? '').trim();
        if (!text && n.from === null) { this.deleteNote(id); return { ok: true, deleted: true }; }
        n.text = text;
        return { ok: true };
    }
    /** Delete a note; returns it, to put back with `addNote(note, note.id)` (undo). */
    deleteNote(id) {
        const i = this.notes.findIndex((x) => x.id === id);
        return i < 0 ? null : this.notes.splice(i, 1)[0];
    }
    /** The notes in the story's order: by paragraph, then where each is written. Copies. */
    allNotes() {
        return [...this.notes].sort((a, b) => a.para - b.para || a.at - b.at || +a.id.slice(2) - +b.id.slice(2)).map((n) => ({ ...n }));
    }

    // ---------- the player's notes on cards ----------
    /** Write (or with no words, remove) the player's note on a card they hold. Nothing in the game reads it. */
    setCardNote(id, text) {
        if (!this.knows(id)) return { ok: false, reason: 'you do not hold that card' };
        text = String(text ?? '').trim();
        if (!text) { this.cardNotes.delete(id); return { ok: true, deleted: true }; }
        this.cardNotes.set(id, { para: this.cardNotes.get(id)?.para ?? this.read - 1, text });
        return { ok: true };
    }
    cardNote(id) { return this.cardNotes.get(id)?.text ?? ''; }
    /** The notes on cards, in the order they were first written: [{card, para, text}]. */
    allCardNotes() { return [...this.cardNotes].map(([card, n]) => ({ card, ...n })); }
    /** A question's words (QUESTION_TEMPLATES), the cards named as the story names them so far. */
    askedText(template, cards) {
        return QUESTION_TEMPLATES[template].text.replace(/\{(\d)\}/g, (_, i) => {
            const id = cards[+i];
            const name = this.nameOf(id);
            return this.model.cards.get(id).section === 'entities' ? name.replace(/^(The|A|An) /, (x) => x.toLowerCase()) : name;
        });
    }

    // ---------- the timeline (world model; engine/timeline.js) ----------
    /** Has the story reached this time window (its `reveal` line)? */
    reached(windowId) {
        const w = (this.windowById ?? (this.windowById = new Map(this.model.windows.map((x) => [x.id, x])))).get(windowId);
        return !!w && (!w.reveal || this.#paraOf(w.reveal) < this.read);
    }

    /** The timeline in one layout ('place' or 'thing'): see engine/timeline.js. */
    timeline(layout = 'place', layer = TL.MINE) { return layout === 'thing' ? TL.byThing(this, layer) : TL.byPlace(this, layer); }
    timelineTimes() { return TL.times(this); }
    /**
     * The propositions the player may pencil knowledge of: those whose card they hold, or that a knowledge
     * question they can see asks about (so no proposition's words show before the story gives them).
     */
    knowablePropositions() {
        return (this.model.data.propositions ?? []).map((p) => p.id).filter((p) => this.knows(p)
            || [...this.model.slots.values()].some((s) => s.track && s.state === knowsName(p) && this.slotVisible(s.id)));
    }
    /**
     * The conditions the player may pencil: those a card they hold speaks of, or a question they can see asks
     * about (so "was it sheathed?" is not offered before the story gives a sheath).
     */
    knowableConditions() {
        const spoken = new Set();
        for (const id of this.unlocked.keys()) {
            const c = this.model.cards.get(id);
            const f = c?.asserts ?? c?.formula;
            if (f) for (const x of slotsIn(f)) { const s = this.model.slots.get(x); if (s?.track) spoken.add(s.state); }
        }
        return (this.model.data.state_conditions ?? []).map((c) => c.id).filter((c) => spoken.has(c)
            || [...this.model.slots.values()].some((s) => s.track && s.state === c && this.slotVisible(s.id)));
    }

    /** One card's own timeline (engine/timeline.js, cardTimeline). */
    cardTimeline(id, layer = TL.MINE) { return TL.cardTimeline(this, id, layer); }
    followedThings(layer = TL.MINE) { return TL.followed(this, layer); }
    /** The layers of the board: the player's own, then each theory they have met (step 4). */
    layers() { return [{ id: TL.MINE, label: 'Your own board' }, ...this.visibleTheories().map((t) => ({ id: t.id, label: t.label, story: !!t.story }))]; }
    /** Does this layer's night fit what the player holds and trusts? (engine/timeline.js, checkLayer) */
    checkLayer(layer = TL.MINE) { return TL.checkLayer(this, layer); }

    /**
     * The theories the player has met: the story's, once their line is read and every card their answers sit on is
     * held, and the player's own.
     */
    visibleTheories() {
        const told = (this.model.data.theories ?? []).filter((t) => {
            const at = t.source?.length ? this.story.find(t.source[0]) : null;
            return at && at.para < this.read && Object.keys(t.assignment).every((s) => this.knows(this.model.slots.get(s).on));
        });
        return [...told.map((t) => ({ ...t, story: true })), ...this.theories];
    }

    /** Follow a card the player holds on the timeline (a row by thing; its marks by place); or stop following it. */
    follow(id) {
        if (!this.knows(id)) return false;
        this.board.unfollowed = this.board.unfollowed.filter((x) => x !== id);
        if (!this.board.followed.includes(id)) this.board.followed.push(id);
        return true;
    }
    unfollow(id) {
        this.board.followed = this.board.followed.filter((x) => x !== id);
        if (!this.board.unfollowed.includes(id)) this.board.unfollowed.push(id);
    }

    #shownTime(time) { return this.timelineTimes().some((t) => t.id === time && t.kind !== 'boundary'); }

    /**
     * Pencil a place for a thing at a time (a free mark: several are several hypotheses); `struck` crosses it out,
     * and the mark stays visible. Only places the player has met, 'elsewhere', at times shown on the board.
     * `aspect` 'held' pencils who has it (a person, animal or group the player holds, or a place where it lies);
     * a condition's id pencils whether it is so ('true' or 'false').
     */
    pencilPlace(thing, time, value, { struck = false, layer = TL.MINE, aspect = 'at' } = {}) {
        if (!this.knows(thing) || !this.#shownTime(time)) return false;
        const kind = this.model.cards.get(value)?.kind;
        if (aspect === 'at' && value !== TL.ELSEWHERE && !(this.knows(value) && kind === 'place')) return false;
        if (aspect === 'held' && value !== TL.ELSEWHERE && !(this.knows(value) && [...TL.BOARD_KINDS.filter((k) => k !== 'object'), 'place'].includes(kind))) return false;
        if (aspect === 'aims' && !(this.model.data.state_aims ?? []).some((a) => a.id === value)) return false;
        const yesNo = [...this.knowableConditions(), ...this.knowablePropositions().map(knowsName)];
        if (aspect !== 'at' && aspect !== 'held' && aspect !== 'aims' && !(yesNo.includes(aspect) && ['true', 'false'].includes(value))) return false;
        if (layer !== TL.MINE && !this.visibleTheories().some((t) => t.id === layer)) return false;
        const same = (p) => p.thing === thing && p.time === time && p.value === value && (p.layer ?? TL.MINE) === layer && TL.aspectOf(p) === aspect;
        this.board.pencil = this.board.pencil.filter((p) => !same(p));
        this.board.pencil.push({ thing, time, value, ...(struck ? { struck: true } : {}), ...(layer !== TL.MINE ? { layer } : {}), ...(aspect !== 'at' ? { aspect } : {}) });
        // Restoring a mark the player ruled out takes the ruling back too.
        const st = !struck && layer === TL.MINE ? TL.stateOf(this, thing, time, aspect, value) : null;
        if (st && this.marks.get(st.slot)?.struck.has(st.value)) this.unstrike(st.slot, st.value);
        if (!this.followedThings(layer).includes(thing)) this.follow(thing);
        return true;
    }
    erasePlace(thing, time, value, layer = TL.MINE, aspect = 'at') {
        this.board.pencil = this.board.pencil.filter((p) => !(p.thing === thing && p.time === time && p.value === value && (p.layer ?? TL.MINE) === layer && TL.aspectOf(p) === aspect));
    }

    /**
     * Commit a mark (step B): prove that the thing was there (had that holder, was in that condition) then. What the
     * player holds and trusts must leave nothing else possible, as for proving any answer; a proven state becomes a
     * card of the player's, citable like an inference. Returns {ok, card} or the check's refusal.
     */
    proveMark(thing, time, value, aspect = 'at') {
        const st = this.#stateFor(thing, time, aspect, value);
        if (st.reason) return { ok: false, reason: st.reason, ...(st.clash ? { clash: st.clash } : {}) };
        const res = this.prove(st.slot, st.value);
        if (!res.ok) return res.reason ? { ...res, reason: 'what you hold and trust does not settle it yet' } : res;
        this.pencilPlace(thing, time, value, { aspect });
        const formula = { eq: [st.slot, st.value] };
        const had = this.concluded.find((c) => JSON.stringify(c.formula) === JSON.stringify(formula) && this.knows(c.id));
        if (had) return { ok: true, card: had.id, used: res.used };
        const cited = [...new Set(res.used.map((k) => this.model.constraints.get(k)).filter((k) => k && !k.definition && !k.world).flatMap((k) => (k.inference ? [k.inference] : k.premises)))].filter((x) => this.knows(x));
        const made = this.conclude(cited, formula, { label: this.stateText(thing, time, aspect, st.value) });
        return made.ok ? { ok: true, card: made.id, used: res.used } : { ok: true, card: null, used: res.used, cardRefused: made.reason ?? made.error ?? 'refused' };
    }

    /** Rule a mark out: as a cross-out of that answer (checked or in pencil, as the options say); the mark is struck. */
    ruleOutMark(thing, time, value, aspect = 'at') {
        const st = this.#stateFor(thing, time, aspect, value);
        if (st.reason) return { ok: false, reason: st.reason, ...(st.clash ? { clash: st.clash } : {}) };
        const res = this.strike(st.slot, st.value);
        if (res.ok) this.pencilPlace(thing, time, value, { aspect, struck: true });
        return res;
    }

    /**
     * The state a mark speaks of ({slot, value}), opening it if the case never declared it (openState: checked
     * against the rules only, with no answer of its own). {reason} where it cannot be opened.
     */
    #stateFor(thing, time, aspect, value) {
        let st = TL.stateOf(this, thing, time, aspect, value);
        // Another game on the same model opened it: hold it too, so it stays while this game's cards speak of it.
        if (st && this.model.opened.some((o) => o.slot === st.slot) && !this.openedStates.includes(st.slot)) this.openedStates.push(openState(this.model, thing, aspect, time));
        let opened = null;
        if (!st) {
            if (!this.knows(thing) || !this.#shownTime(time)) return { reason: 'that is not on your board' };
            if (!this.#ensurePart(time)) return { reason: 'that time cannot be checked' };
            try { opened = openState(this.model, thing, aspect, time); } catch (e) { return { reason: e.message }; }
            this.openedStates.push(opened);
            // The case's ties are unchanged (the opened window has its own), so the clashes found still stand: the
            // cache is checked again, not thrown away.
            if (this.clashCache) this.clashCache = { ...this.clashCache, key: null };
            st = TL.stateOf(this, thing, time, aspect, value);
        }
        // A cell means its whole time: if what the player trusts, with the world's ties, cannot give the thing one
        // answer there (it moves within that time, say), nothing about the cell can be proven. Say why, and close a
        // state opened for it.
        const slot = st?.slot ?? opened;
        const active = this.#withTies(this.workingConstraints(), [slot]);
        if (!this.model.problem.consistent(active).ok) {
            const clash = this.model.problem.explainConflict(active) ?? [];
            if (opened) {
                closeState(this.model, opened);
                this.openedStates = this.openedStates.filter((x) => x !== opened);
            }
            const who = this.nameOf(thing);
            return { reason: `${who} has no single ${aspect === 'at' ? 'place' : aspect === 'held' ? 'holder' : 'answer'} throughout this time: what you trust ${aspect === 'at' ? `puts ${who} in more than one place then` : 'gives more than one'}. Split the time at an event to place ${who} before or after it.`, clash };
        }
        return st ?? { reason: 'that is not one of the answers here' };
    }

    /**
     * Make sure the model has this time: a window, a part the case splits, or a part of the player's own split
     * (opened, with its parents, with openSplit). False if it is none of these.
     */
    #ensurePart(time) {
        if (this.model.windows.some((w) => w.id === time) || this.model.subwindows.has(time)) {
            const sw = this.model.subwindows.get(time);
            // Opened by another game on the same model: hold it too.
            if (sw?.opened && !this.openedSplits.some(([w, by]) => w === sw.parent && by === sw.by)) { openSplit(this.model, sw.parent, sw.by); this.openedSplits.push([sw.parent, sw.by]); }
            return true;
        }
        const sp = this.board.splits.find((x) => time === TL.partId(x.time, 'before', x.by) || time === TL.partId(x.time, 'after', x.by));
        if (!sp || !this.#ensurePart(sp.time)) return false;
        try { openSplit(this.model, sp.time, sp.by); } catch { return false; }
        this.openedSplits.push([sp.time, sp.by]);
        if (this.clashCache) this.clashCache = { ...this.clashCache, key: null };
        return true;
    }

    /**
     * Commit an event's place in a split window: prove it happened before (or after) the event that splits it, and
     * so on up the parts (`part` is where it is placed). The order questions are the case's or, for the player's
     * own split, opened for it. A proven order becomes a card, as a proven state does.
     */
    proveOrder(event, part) {
        if (!this.knows(event) || !this.#shownTime(part)) return { ok: false, reason: 'that is not on your board' };
        if (!this.#ensurePart(part)) return { ok: false, reason: 'that time cannot be checked' };
        const sw = this.model.subwindows.get(part);
        if (!sw) return { ok: false, reason: 'that is a whole window, not a part of one' };
        const conds = sw.path.filter(([, by]) => by !== event).map(([dir, by]) => [`ord.${event.slice(2)}.${by.slice(2)}`, dir, by]);
        if (conds.some(([slot]) => !this.model.slots.has(slot))) return { ok: false, reason: 'a clue you hold puts it in another window' };
        // As for a state: what is trusted must be consistent, or nothing can be proven of it.
        const working = this.workingConstraints();
        if (!this.model.problem.consistent(working).ok) return { ok: false, reason: 'some of the clues you trust clash: one of them must be false', clash: this.model.problem.explainConflict(working) ?? [] };
        const formula = conds.length === 1 ? { eq: [conds[0][0], conds[0][1]] } : { and: conds.map(([slot, dir]) => ({ eq: [slot, dir] })) };
        const res = this.checkConclusion(formula);
        if (!res.ok) return res.reason ? { ...res, reason: 'what you hold and trust does not settle it yet' } : res;
        for (const [slot, dir] of conds) this.#mark(slot).proven = { value: dir, cited: true, used: res.used };
        this.placeEvent(event, part);
        const had = this.concluded.find((c) => JSON.stringify(c.formula) === JSON.stringify(formula) && this.knows(c.id));
        if (had) return { ok: true, card: had.id, used: res.used };
        const name = (e) => `“${this.nameOf(e)}”`;
        const label = `${name(event)} happened ${conds.map(([, dir, by]) => `${dir} ${name(by)}`).join(', and ')}`;
        const cited = [...new Set(res.used.map((k) => this.model.constraints.get(k)).filter((k) => k && !k.definition && !k.world).flatMap((k) => (k.inference ? [k.inference] : k.premises)))].filter((x) => this.knows(x));
        const made = this.conclude(cited, formula, { label });
        return made.ok ? { ok: true, card: made.id, used: res.used } : { ok: true, card: null, used: res.used, cardRefused: made.reason ?? made.error ?? 'refused' };
    }

    /** A state in words: "John Straker was at Straker's villa (Tuesday, 1 a.m.)". */
    stateText(thing, time, aspect, value) {
        const label = this.timelineTimes().find((t) => t.id === time)?.label ?? this.model.windows.find((w) => w.id === time)?.label ?? time;
        const who = this.nameOf(thing);
        const what = value === TL.ELSEWHERE ? 'somewhere else' : this.nameOf(value).replace(/^(The|A|An) /, (a) => a.toLowerCase());
        if (aspect === 'at') return `${who} was ${value === TL.ELSEWHERE ? 'somewhere else' : `at ${what}`} (${label})`;
        if (aspect === 'held') return this.model.cards.get(value)?.kind === 'place' ? `${who} lay at ${what} (${label})` : `${what} had ${who} (${label})`;
        const prop = (this.model.data.propositions ?? []).find((p) => knowsName(p.id) === aspect);
        if (prop) return `${who} ${value === 'true' ? 'knew' : 'did not know'} this: “${prop.text}” (${label})`;
        if (aspect === 'aims') return `${who} was trying ${((this.model.data.state_aims ?? []).find((a) => a.id === value)?.label ?? value).replace(/^To /, 'to ')} (${label})`;
        const cond = (this.model.data.state_conditions ?? []).find((c) => c.id === aspect);
        return `${who} was ${value === 'true' ? '' : 'not '}${cond?.id ?? aspect} (${label})`;
    }

    /**
     * Split a time shown on the board at an event the player holds, into the part before it and the part after.
     * The window, and what is in it, stays. Returns the two parts' ids, or null.
     */
    splitTime(time, event) {
        if (!this.knows(event) || this.model.cards.get(event)?.section !== 'events') return null;
        if (!this.#shownTime(time) || this.board.splits.some((s) => s.time === time || s.by === event)) return null;
        this.board.splits.push({ time, by: event });
        return [TL.partId(time, 'before', event), TL.partId(time, 'after', event)];
    }
    /** Undo a split: its parts (and any splits inside them) go, and what was placed or pencilled there with them. */
    unsplitTime(time) {
        const sp = this.board.splits.find((s) => s.time === time);
        if (!sp) return;
        const gone = (id) => id.startsWith(`${TL.partId(time, 'before', sp.by)}`) || id.startsWith(`${TL.partId(time, 'after', sp.by)}`);
        this.board.splits = this.board.splits.filter((s) => s !== sp && !gone(s.time));
        this.board.pencil = this.board.pencil.filter((p) => !gone(p.time));
        this.board.placed = this.board.placed.filter((p) => !gone(p.time));
    }
    /** Move an event the player holds into a part of the window it is in (or back out, with null). */
    placeEvent(event, time) {
        this.board.placed = this.board.placed.filter((p) => p.event !== event);
        if (time === null) return true;
        if (!this.knows(event) || !this.#shownTime(time)) return false;
        this.board.placed.push({ event, time });
        return true;
    }

    // ---------- doubt ----------
    /** Any claim the player holds can be doubted. Its question "Is it true?" opens, and it stops counting as fact. */
    canSuspect(id) { return this.knows(id) && this.model.claimForms.has(id); }
    /**
     * Doubt a clue. `kind` says how, for a statement whose speaker's belief the case can read:
     * 'mistaken' (he believed it, and it is false) or 'lying' (he did not believe it); none is the plain doubt (it
     * counts nowhere, and "Is it true?" opens). Doubting again with another kind changes it.
     */
    suspect(id, kind = null) {
        if (!this.canSuspect(id)) return false;
        if (kind && !this.doubtKinds(id).includes(kind)) return false;
        this.suspected.add(id);
        if (kind) this.doubtKind.set(id, kind); else this.doubtKind.delete(id);
        return true;
    }
    unsuspect(id) {
        this.suspected.delete(id); this.doubtKind.delete(id); this.doubtReason.delete(id);
        // A defeat is a doubt with the exception as its reason: trusting the card again withdraws it.
        for (const [key, r] of this.raised) if (r.id === id && r.status === 'established') this.raised.delete(key);
    }
    /**
     * Why the player doubts a clue (recorded only):
     * one of DOUBT_REASONS, or null to clear it. Only for a clue they doubt.
     */
    setDoubtReason(id, reason) {
        if (!this.suspected.has(id) || (reason !== null && !DOUBT_REASONS.includes(reason))) return false;
        if (reason) this.doubtReason.set(id, reason); else this.doubtReason.delete(id);
        return true;
    }
    /**
     * The readings a doubt of this clue may take beyond the plain one: ['mistaken', 'lying'] for a statement; along a
     * reporting chain, one pair per speaker ('lying:straker', 'mistaken:mrs_straker').
     */
    doubtKinds(id) { return Object.keys(this.model.claimForms.get(id) ?? {}).filter((k) => /^(mistaken|lying)(:|$)/.test(k)); }
    /** Who passed a statement on, in order (its reporting chain, then the one the story quotes): [{by, to}]. */
    chainOf(id) {
        const a = (this.model.cards.get(id)?.attested ?? []).find((x) => x.chain?.length);
        return a ? [...a.chain.map((l) => ({ by: l.by, to: l.to })), { by: a.by, to: a.to ?? null }] : [];
    }
    /** The parts a statement can be split into (claims with `part_of`): what was seen, what concluded. */
    partsOf(id) {
        if (!this.partsByClaim) {
            this.partsByClaim = new Map();
            for (const c of this.model.data.claims ?? []) if (c.part_of) this.partsByClaim.set(c.part_of, [...(this.partsByClaim.get(c.part_of) ?? []), c.id]);
        }
        return this.partsByClaim.get(id) ?? [];
    }
    /**
     * Split a statement the player holds into its parts: the parts are dealt, each to trust or doubt apart, and the
     * statement itself counts nowhere from then on (as a plain doubt does). Returns {ok, parts} or {ok: false, reason}.
     */
    splitClaim(id) {
        if (!this.knows(id)) return { ok: false, reason: 'you do not hold that clue' };
        const parts = this.partsOf(id).filter((x) => !this.hidden.has(x));
        if (!parts.length) return { ok: false, reason: 'this statement does not come apart' };
        this.splitClaims.add(id);
        for (const x of parts) this.#unlock(x, this.read - 1);
        this.moved = true;
        return { ok: true, parts };
    }
    // ---------- exceptions ----------

    /**
     * The rule applications a card rests on, each with the named exceptions of its rule: [{n, rule, bind,
     * exceptions: [{id, rule, text, formula, source, para}]}]. An authored inference lists its own (`#rule<n>`); a
     * rule the player applied is one application. `para` is where the exception's source line is (null: none).
     */
    applicationsOf(id) {
        const card = this.model.cards.get(id);
        if (!card) return [];
        const uses = [];
        if (card.section === 'applied') uses.push({ n: 1, rule: card.rule, bind: card.bind ?? {} });
        else for (let n = 1; this.model.constraints.has(`${id}#rule${n}`); n++) {
            const k = this.model.constraints.get(`${id}#rule${n}`);
            uses.push({ n, rule: k.rule, bind: k.bind ?? {} });
        }
        return uses.map((u) => ({
            ...u,
            exceptions: namedExceptions(this.model.cards.get(u.rule)).map((x) => ({
                id: x.id, rule: u.rule, text: x.text, source: x.source ?? null,
                para: x.source?.length ? this.#paraOf(x.source[0]) : null,
                formula: exceptionFormula(this.model, u.rule, x.id, u.bind),
            })),
        }));
    }

    /**
     * The exceptions the player may raise against a card they hold: those of the rules it applies, once the rule is
     * held and the exception's own line (if it has one) has been read. Each with its application `n`.
     */
    exceptionsOf(id) {
        if (!this.knows(id)) return [];
        return this.applicationsOf(id).flatMap((a) => a.exceptions.filter((x) => this.knows(a.rule) && (x.para === null || x.para < this.read)).map((x) => ({ ...x, n: a.n })));
    }

    /** The card and what the player holds that rests on it (a check of an exception raised against it leaves them out). */
    #restingOn(id) {
        const out = new Set([id]);
        const held = [...this.heldInferences(), ...this.heldApplied()];
        for (let grew = true; grew;) {
            grew = false;
            for (const x of held) if (!out.has(x) && (this.model.cards.get(x)?.premises ?? []).some((p) => out.has(p))) { out.add(x); grew = true; }
        }
        return out;
    }

    /**
     * Where an exception stands against what the player holds and trusts, leaving out the card it is raised against
     * and what rests on it: 'ruled-out' (what they hold contradicts it), 'established' (what they hold entails it)
     * or 'open'. An exception with no formula is always open. Returns {status, used?}.
     */
    exceptionStatus(id, formula) {
        if (!formula) return { status: 'open' };
        // Left out as well: every use of a default whose exception, so grounded, is this one (the same default over
        // the same events, in another inference, answers it only by assuming it does not hold).
        const same = JSON.stringify(formula);
        const skip = this.#restingOn(id);
        for (const k of this.model.constraints.values()) if (k.exceptions?.some((x) => JSON.stringify(x.formula) === same)) for (const x of this.#restingOn(k.inference)) skip.add(x);
        for (const a of this.applied) if (JSON.stringify(namedExceptions(this.model.cards.get(a.rule)).map((u) => exceptionFormula(this.model, a.rule, u.id, a.bind))).includes(same)) for (const x of this.#restingOn(a.id)) skip.add(x);
        const active = this.#withTies(this.workingConstraints().filter((kid) => !skip.has(this.model.constraints.get(kid).inference)), slotsOf(formula));
        for (const [status, extra] of [['ruled-out', formula], ['established', { not: formula }]]) {
            if (!this.model.problem.consistent(active, {}, { extra: [extra], focus: true }).ok) return { status, used: this.model.problem.explainConflict(active, {}, { extra: [extra] }) ?? [] };
        }
        return { status: 'open' };
    }

    /**
     * Raise a named exception against application `n` of a card the player holds. Ruled out by what they hold:
     * refused, with what rules it out. Open: a reservation (the card still counts, marked). Established: a defeat
     * (the card counts nowhere, as a plain doubt does, with the exception as its reason).
     * Returns {ok, status, used} or {ok: false, status?, used?, reason}.
     */
    raise(id, n, exception) {
        if (!this.knows(id)) return { ok: false, reason: 'you do not hold that card' };
        const e = this.exceptionsOf(id).find((x) => x.n === n && x.id === exception);
        if (!e) return { ok: false, reason: 'that exception cannot be raised there' };
        const st = this.exceptionStatus(id, e.formula);
        if (st.status === 'ruled-out') return { ok: false, ...st, reason: 'what you hold rules it out' };
        this.moved = true;
        const key = `${id}#${n}:${exception}`;
        this.raised.set(key, { id, n, rule: e.rule, exception, status: st.status, para: this.raised.get(key)?.para ?? this.read - 1 });
        if (st.status === 'established') { this.suspected.add(id); this.doubtKind.delete(id); this.doubtReason.delete(id); }
        return { ok: true, status: st.status, used: st.used ?? [] };
    }

    /** Take back a raised exception (a defeated card counts again once no defeat stands against it). */
    withdraw(id, n, exception) {
        const key = `${id}#${n}:${exception}`;
        const r = this.raised.get(key);
        if (!r) return false;
        this.raised.delete(key);
        if (r.status === 'established' && ![...this.raised.values()].some((x) => x.id === id && x.status === 'established')) this.unsuspect(id);
        return true;
    }

    /** The exceptions raised against a card, each with where it stands now (a reservation may since be ruled out). */
    raisedOn(id) {
        return [...this.raised.values()].filter((r) => r.id === id).map((r) => {
            const e = this.applicationsOf(id).find((a) => a.n === r.n)?.exceptions.find((x) => x.id === r.exception);
            return { ...r, text: e?.text, now: r.status === 'established' ? 'established' : this.exceptionStatus(id, e?.formula).status };
        });
    }

    /** Does a held card rest on a card the player has defeated? (It is marked, not removed.) */
    restingOnDefeated(id) {
        return [...this.raised.values()].some((r) => r.status === 'established' && r.id !== id && this.#restingOn(r.id).has(id));
    }

    /** What the player doubts or no longer counts: doubted clues, and the statements they split. */
    #discounted() { return this.splitClaims.size ? new Set([...this.suspected, ...this.splitClaims]) : this.suspected; }
    isSuspected(id) { return this.suspected.has(id); }

    /** The doubted claims a proof's constraints trusted: the proof no longer stands. */
    lapsedBy(used) {
        return (used ?? []).map((k) => trustedClaim(this.model, k)).filter((c) => c && this.suspected.has(c));
    }

    /** The claims a proof takes on trust (those someone in the story told, rather than the narrator). */
    restsOn(used) {
        return (used ?? []).map((k) => trustedClaim(this.model, k)).filter((c) => c && (this.model.cards.get(c).attested ?? []).some((a) => ['testimony', 'admission', 'report', 'inference'].includes(a.via)));
    }

    // ---------- reading ----------
    finished() { return this.read >= this.story.paragraphs.length; }

    /**
     * What the next paragraph waits for, not yet made: reasoning steps (the 'wait' pace), or incremental mode's waits
     * ({para, row} a row to make; {para, keep, rows} a move to make before the story makes it impossible, unless the
     * rows it serves are made already).
     */
    blockers() {
        if (this.finished()) return [];
        if (this.pace === INCREMENTAL) return this.#waitsOpen(this.read);
        return [...(this.gates.get(this.read) ?? [])].filter((s) => !this.stepMade(s));
    }

    /** Incremental mode: the waits before paragraph `p` not yet met. */
    #waitsOpen(p) {
        const waits = this.waits.get(p) ?? [];
        if (!waits.length) return [];
        const made = madeRows(this);
        return waits.filter((w) => (w.row ? !made.has(w.row) : !(this.#keeps(w.keep) || w.rows.every((r) => made.has(r)))));
    }
    /** Does the player have what an incremental wait keeps: an inference held, or an answer proposed? */
    #keeps(k) {
        if (k.inferences) return k.inferences.every((id) => this.knows(id));
        if (k.listed) return !!this.marks.get(k.listed[0])?.listed?.has(k.listed[1]);
        return false;
    }
    // ---------- incremental mode: is part of a move onto something? ----------
    // As "onto something" is for an inference (propose), for the moves whose spaces are products: an absence, a sealed
    // check, a drop. Each answers for a part of a move, over the moves that would make a row the record counts, whose
    // cards are all in hand and whose time has not passed. Never for the part that is a guess at the story itself (a
    // check's expected result, a drop's reason): those are tried whole, with the wait or dropCheck as their check.
    // False outside incremental mode.

    /** Does an absence the player could file now take these parts (any of expectation, time, witness)? */
    absenceOnto({ expectation = null, time = null, witness = null } = {}) {
        if (this.pace !== INCREMENTAL) return false;
        const root = time === null ? null : String(time).split('.').slice(0, 2).join('.');
        return this.fileableAbsences().some((a) => (expectation === null || a.expectation === expectation)
            && (witness === null || a.witness === witness) && (root === null || (a.windows.includes(root) && this.reached(root))));
    }
    /** Does a check a row still waits for (one that scores, not yet sealed), which Holmes has yet to make, take this verb
     *  and these fields ({field: card}, any)? With `slot`: does such a row expect an answer to that question (a question
     *  the player holds; never the answer's value)? */
    sealOnto(verb, fields = {}, { slot = null } = {}) {
        if (this.pace !== INCREMENTAL || !CHECK_TEMPLATES[verb]) return false;
        if (slot !== null && !(this.model.slots.has(slot) && this.slotVisible(slot))) return false;
        const thoughts = new Map((this.model.data.thoughts ?? []).filter((t) => t.holmes && !t.holmes.never && t.holmes.paras?.length).map((t) => [t.id, t]));
        const asks = (r) => slot === null || thoughts.get(r.thought).checks.some((w) => w.check === r.check && w.answer && slotsIn(w.answer).has(slot));
        const counted = new Set(this.checkScores().filter((r) => thoughts.has(r.thought) && (r.sealed === null || r.hedged) && asks(r)).map((r) => r.check));
        return (this.model.data.checks ?? []).some((ck) => counted.has(ck.id) && ck.at >= this.read && ck.plans.some((p) => p.verb === verb
            && CHECK_TEMPLATES[verb].fields.every((f) => !p[f] || p[f].some((c) => this.knows(c)))
            && Object.entries(fields).every(([f, c]) => this.knows(c) && (!p[f] || p[f].includes(c)))));
    }
    /** Is this hypothesis ({theory} or {slot, value}), shown to the player, one the record counts dropping, not yet past
     *  and not yet dropped for a reason that holds? */
    dropOnto(target) {
        if (this.pace !== INCREMENTAL || !target) return false;
        const shown = target.theory ? this.visibleTheories().some((t) => t.id === target.theory) : this.slotVisible(target.slot) && this.offered(target.slot, target.value);
        if (!shown) return false;
        const thoughts = new Map((this.model.data.thoughts ?? []).map((t) => [t.id, t]));
        return this.dropScores().some((r) => r.deadline !== null && r.deadline >= this.read && r.held === null && dropKey(thoughts.get(r.thought).dropped) === dropKey(target));
    }

    /**
     * Incremental mode's check for moves the game otherwise never checks (notices, sealed checks): how many of the
     * rows the story waits on now the move has made. Run `move` and compare; 0 outside incremental mode.
     */
    #lifts(move) {
        if (this.pace !== INCREMENTAL || this.finished()) return move();
        const before = this.#waitsOpen(this.read).filter((w) => w.row).length;
        const res = move();
        if (res?.ok === false) return res;
        return { ...res, lifts: before - this.#waitsOpen(this.read).filter((w) => w.row).length };
    }

    /** The action the next paragraph shows Holmes doing, if any (labels the read-on button). */
    nextAction() {
        return this.actions.find((a) => this.story.anchors.actions.get(a.id) === this.read) ?? null;
    }

    advance() {
        if (this.finished()) return { ok: false, end: true };
        this.#noteMade();
        const blocking = this.blockers();
        if (blocking.length && (this.pace === WAIT || this.pace === INCREMENTAL)) return { ok: false, needs: blocking };
        this.told.push(...blocking);
        const before = new Set(this.unlocked.keys());
        this.#readNext();
        return { ok: true, para: this.read - 1, newCards: [...this.unlocked.keys()].filter((k) => !before.has(k)) };
    }

    /** The first paragraph of the next scene, or the end. */
    nextSceneAt() {
        return this.sceneStarts.find((p) => p > this.read) ?? this.story.paragraphs.length;
    }

    /** Read on until paragraph `target` is the next to read (stopping early where the story waits). */
    readTo(target) {
        const newCards = [];
        let read = 0;
        while (this.read < target) {
            const res = this.advance();
            if (!res.ok) return { read, newCards, stopped: res };
            read++;
            newCards.push(...res.newCards);
        }
        return { read, newCards };
    }

    readToNextScene() { return this.readTo(this.nextSceneAt()); }

    /** The paragraph just before Holmes's next deduction (where the story would wait for it), or the end. */
    nextDeductionAt() {
        const ahead = [...(this.gates?.keys() ?? [])].filter((p) => p > this.read).sort((a, b) => a - b);
        return ahead[0] ?? this.story.paragraphs.length;
    }

    /**
     * Read on to just before Holmes's next deduction, so the player can try it first. Stops early where the
     * story waits (the 'wait' pace). Returns how many paragraphs were read and the cards they brought.
     */
    readToNextDeduction() { return this.readTo(this.nextDeductionAt()); }

    #readNext() {
        const p = this.read;
        this.#settleLeads(p);
        this.read++;
        this.#process(p);
    }

    #process(p) {
        if (this.background === BG_RELEVANT) for (const [r, at] of this.ruleAt) if (at === p) this.#unlock(r, p);
        // All at once, but a withheld fact still waits for the story to state it.
        if (this.background === BG_START) for (const r of this.withheld) if (this.ruleAt.get(r) === p) this.#unlock(r, p);
        // Asked about already: the card recalls each further fact as the story reaches its subject.
        if (this.background === BG_ASK) {
            for (const [card] of this.asked) for (const r of this.rulesOn.get(card) ?? []) if (this.ruleAt.get(r) === p) this.#unlock(r, p);
        }
        for (const a of this.actions) {
            if (this.story.anchors.actions.get(a.id) !== p) continue;
            this.done.push(a.id);
            for (const i of a.yields?.items ?? []) this.items.add(i);
        }
        if (!this.collecting()) for (const s of this.story.spans[p]) for (const id of s.ids) this.#unlock(id, p);
        // Inferences a character states here (Holmes's where the story tells his step) arrive by themselves.
        for (const { id, by } of this.statedAt.get(p) ?? []) {
            if (this.knows(id)) continue;
            this.#unlock(id, p);
            this.inferenceHow.set(id, { how: 'stated', by });
        }
        // Trivial files an absence for the player as soon as it can be filed.
        if (this.autoSolves()) for (const a of this.fileableAbsences()) this.fileAbsence(a.expectation, a.windows[0], a.witness);
        // The story is about to wait on a deduction: the card that holds its question is dealt now.
        for (const id of this.gates?.get(p + 1) ?? []) {
            const c = this.routeById.get(id).concludes;
            const slot = c.slot ?? c.formula.eq?.[0];
            if (slot) this.#unlock(this.model.slots.get(slot)?.on, p);
        }
    }

    /** Hard mode: the player clicked text in paragraph `para` covering these ids. Returns the newly collected. */
    collect(para, ids) {
        if (para >= this.read) return [];
        const before = new Set(this.unlocked.keys());
        for (const id of ids) this.#unlock(id, para);
        return [...this.unlocked.keys()].filter((k) => !before.has(k));
    }

    #unlock(id, para) {
        const c = this.model.cards.get(id);
        if (!c || this.unlocked.has(id) || this.hidden.has(id)) return;
        this.unlocked.set(id, { para, at: this.seq++ });
        if (['claims', 'inferences', 'applied'].includes(c.section)) for (const e of this.claimEvents.get(id) ?? []) this.#unlock(e, para);
        // Trivial: an inference comes as soon as its premises are held (the game does the reasoning). An implicit
        // inference (a step no reader notices making) comes so at every level, shown as following from them.
        for (const k of this.inferencesUsing.get(id) ?? []) {
            const inf = this.inferenceById.get(k);
            if (!this.autoSolves() && !inf.implicit) continue;
            if (this.knows(k) || !inf.premises.every((x) => this.unlocked.has(x))) continue;
            if (!this.inferenceWaits.get(k).every((e) => this.unlocked.has(e))) continue;
            this.#unlock(k, para);
            this.inferenceHow.set(k, { how: inf.implicit ? 'implicit' : 'auto' });
        }
    }

    // ---------- absences ----------
    /**
     * The absences the case lets the player file: claim id → {id, para, expectation, windows, witness}. An absence
     * is a clue no line states: something expected (a default rule) did not happen in a time, and a witness would
     * have registered it. It is never dealt by mention; it comes when filed, or at a later attestation of its own.
     */
    absenceById() {
        if (!this.absences) {
            this.absences = new Map();
            for (const c of this.model.data.claims ?? []) {
                const a = (c.attested ?? []).find((x) => x.via === 'absence' && x.files);
                const para = this.story.absenceAt?.get(c.id);
                if (a && para !== undefined) this.absences.set(c.id, { id: c.id, para, ...a.files });
            }
        }
        return this.absences;
    }
    /** The absences the player could file now (held expectation and witness, the time reached), not yet held. */
    fileableAbsences() {
        return [...this.absenceById().values()].filter((a) => !this.knows(a.id) && !this.hidden.has(a.id) && a.para < this.read
            && this.knows(a.expectation) && this.knows(a.witness) && a.windows.some((w) => this.reached(w)));
    }
    /**
     * File an absence: `expectation` (a rule the player holds) expected something that did not happen at `time`
     * (a window or a part of one on the board), and `witness` (a clue the player holds) would have registered it.
     * If the case has that absence, its clue is dealt: {ok: true, id}. Otherwise {ok: false, reason}; nothing is lost.
     */
    fileAbsence(expectation, time, witness) {
        this.moved = true;
        if (!this.knows(expectation) || this.model.cards.get(expectation)?.section !== 'rules') return { ok: false, reason: 'choose a background fact you hold: what should have happened' };
        if (!this.knows(witness) || this.model.cards.get(witness)?.section !== 'claims') return { ok: false, reason: 'choose a clue you hold: who or what would have noticed it' };
        const root = String(time).split('.').slice(0, 2).join('.');
        if (!this.reached(root)) return { ok: false, reason: 'choose a time the story has reached' };
        const a = [...this.absenceById().values()].find((x) => x.expectation === expectation && x.witness === witness && x.windows.includes(root) && x.para < this.read);
        if (!a) return { ok: false, reason: 'the story does not bear that out' };
        if (this.knows(a.id)) return { ok: true, id: a.id, existing: true };
        if (this.hidden.has(a.id)) return { ok: false, reason: 'the story does not bear that out' };
        const para = this.read - 1;
        this.#unlock(a.id, para);
        this.filed.push({ id: a.id, para });
        if (this.clashCache) this.clashCache = { ...this.clashCache, key: null };
        return { ok: true, id: a.id };
    }

    // ---------- hints ----------
    /** Log a hint given at the paragraph just read: the row it serves (thought and family), its rung, and when
     *  (`at`, the page's clock: the cooldown counts from it). The log is never read by a score. */
    logHint(thought, family, rung, at = null) {
        const h = { para: this.read - 1, thought, family, rung, at };
        this.hintLog.push(h);
        return h;
    }

    // ---------- the player's mark "important" ----------
    /**
     * Mark a held card important: the player's own mark. It lists the card first among theirs and the search tries it
     * early; nothing is checked, told or scored. It takes the card out of the unimportant ones (the marks exclude each other).
     */
    markImportant(card) {
        if (!this.knows(card)) return { ok: false, reason: 'you do not hold that card' };
        const was = this.important.get(card);
        this.important.set(card, { para: was?.para ?? this.read - 1 });
        this.setAsideAt.delete(card);
        return { ok: true };
    }
    unmarkImportant(card) { return this.important.delete(card); }
    isImportant(card) { return this.important.has(card); }

    // ---------- leads ----------
    /** The case's leads (leads.json) by id, each with `at` (the paragraph its last quote is in) and `deadline` (Holmes's
     *  first paragraph on the NOTICE thought it scores for; for a lead that scores nothing, the paragraph that answers it;
     *  for a lead with a `check`, the paragraph Holmes makes the check, if that comes first). */
    leadById() {
        if (this.leadCache) return this.leadCache;
        const thoughts = new Map((this.model.data.thoughts ?? []).map((t) => [t.id, t]));
        const checks = new Map((this.model.data.checks ?? []).map((c) => [c.id, c]));
        this.leadCache = new Map((this.model.data.leads ?? []).map((l) => {
            const t = l.scores ? thoughts.get(l.scores) : null;
            const paraOf = (qs) => Math.max(0, ...(qs ?? []).map((q) => this.story.find(q)?.para ?? Infinity));
            const answerAt = l.answer ? paraOf(l.answer_source) : null;
            // A lead that scores settles at Holmes's paragraph; one that scores nothing (a false lead, or a true one
            // Holmes never draws attention to) settles when the story answers it, and frees its place then. A lead with
            // a check settles where Holmes makes it, if that comes first: from there the story shows him on it.
            const own = t ? (t.holmes?.paras?.length ? t.holmes.paras[0] : null) : answerAt;
            const ck = l.check ? checks.get(l.check)?.at ?? null : null;
            return [l.id, { ...l, at: paraOf(l.source), answerAt, deadline: own === null ? ck : ck === null ? own : Math.min(own, ck) }];
        }));
        return this.leadCache;
    }
    /** Is the lead proposed: its quotes read and the cards it needs held? */
    leadProposed(id) {
        const l = this.leadById().get(id);
        return !!l && l.at < this.read && (l.needs ?? []).every((c) => this.knows(c));
    }
    /**
     * The leads the game proposes, in the order they came: each {id, text, at, state}, state 'investigating', 'open' or
     * 'settled' (its deadline is read: Holmes's paragraph, or the story's answer; `investigated` says whether it was under investigation then, `answer` the
     * story's answer once its quotes are read, else null: pending; `real` false for a false lead). Incremental mode: an
     * investigated lead's `result`, 'something' or 'nothing yet'. Never says which leads score.
     */
    leads() {
        return [...this.leadById().values()].filter((l) => this.leadProposed(l.id)).sort((a, b) => a.at - b.at).map((l) => {
            const settled = this.leadsSettled.get(l.id);
            const result = this.investigating.get(l.id)?.result ?? settled?.result;
            return { id: l.id, text: l.text, at: l.at, state: settled ? 'settled' : this.investigating.has(l.id) ? 'investigating' : 'open', ...(result && { result }), ...(settled && { investigated: settled.at !== null, real: !l.false, answer: l.answerAt !== null && l.answerAt < this.read ? l.answer : null }) };
        });
    }
    /** Incremental mode: the open leads in the order the investigations take them: the player's first, then as they came. */
    leadOrder() {
        const open = this.leads().filter((l) => l.state === 'open');
        const first = this.leadFirst.map((id) => open.find((l) => l.id === id)).filter(Boolean);
        return [...first, ...open.filter((l) => !this.leadFirst.includes(l.id))];
    }
    /** Put a lead first in the order (incremental mode); again, it goes back to where it came. */
    putLeadFirst(id) {
        if (!this.leadById().has(id)) return false;
        this.leadFirst = this.leadFirst.filter((x) => x !== id);
        this.leadFirst.unshift(id);
        return true;
    }
    unputLeadFirst(id) { const n = this.leadFirst.length; this.leadFirst = this.leadFirst.filter((x) => x !== id); return this.leadFirst.length < n; }
    isInvestigating(id) { return this.investigating.has(id); }
    /** How many leads may be under investigation at a time (the option `leads`); Infinity in incremental mode. */
    leadBudget() { return this.pace === INCREMENTAL ? Infinity : Number(this.opts.leads ?? 8); }
    /** Was the lead under investigation, now or when Holmes's paragraph was read (the paragraph it began, or null)? */
    investigatedAt(id) {
        const s = this.leadsSettled.get(id);
        return s ? s.at : this.investigating.get(id)?.para ?? null;
    }
    /**
     * Put a proposed lead under investigation: it scores if it still is when the story reaches Holmes's paragraph on it.
     * Refused (`full: true`) when as many leads as the budget allows are under investigation already: nothing is
     * dropped to make room. Incremental mode: `lifts` says how many of the rows the story waits on it made.
     */
    investigate(id) {
        return this.#lifts(() => {
            if (!this.leadProposed(id)) return { ok: false, reason: 'no such lead yet' };
            if (this.leadsSettled.has(id)) return { ok: false, reason: 'the story has settled this lead already' };
            if (this.investigating.has(id)) return { ok: true };
            if (this.investigating.size >= this.leadBudget()) return { ok: false, full: true, reason: `${this.investigating.size} leads are under investigation, as many as you may have at a time: stop one first` };
            // Incremental mode: the investigation (the page's minute) ends with what it found: something, for a lead that
            // goes somewhere; nothing yet, for a false one, until the story settles it.
            const result = this.pace === INCREMENTAL ? (this.leadById().get(id).false ? 'nothing yet' : 'something') : null;
            this.investigating.set(id, { para: this.read - 1, ...(result && { result }) });
            this.leadFirst = this.leadFirst.filter((x) => x !== id);
            return { ok: true, ...(result && { result }) };
        });
    }
    stopInvestigating(id) { return !this.leadsSettled.has(id) && this.investigating.delete(id); }
    /** Before paragraph p is read: the leads whose deadline it is are settled, as they stand. */
    #settleLeads(p) {
        for (const l of this.leadById().values()) {
            if (l.deadline !== p || this.leadsSettled.has(l.id)) continue;
            const n = this.investigating.get(l.id);
            this.leadsSettled.set(l.id, { at: n?.para ?? null, ...(n?.result && { result: n.result }) });
            this.investigating.delete(l.id);
        }
    }
    /**
     * The notable details the annotation lists (NOTICE thoughts with `notices`), each scored by its leads: Holmes's
     * paragraph (the first where he draws attention to it; null if he never does), `investigated` the paragraph a lead
     * for it was put under investigation (and still was at Holmes's paragraph, or still is), and whether that was
     * before Holmes's (it scores). Nothing counts in Trivial.
     */
    noticeScores() {
        const leadsFor = new Map();
        for (const l of this.leadById().values()) if (l.scores) (leadsFor.get(l.scores) ?? leadsFor.set(l.scores, []).get(l.scores)).push(l.id);
        return (this.model.data.thoughts ?? []).filter((t) => t.tag === 'NOTICE' && t.notices?.length).map((t) => {
            const leads = leadsFor.get(t.id) ?? [];
            const at = leads.map((id) => this.investigatedAt(id)).filter((x) => x !== null);
            const investigated = this.autoSolves() || !at.length ? null : Math.min(...at);
            // Holmes's paragraph, or his check on one of its leads where that comes first (the leads settle there).
            const own = t.holmes?.paras?.length ? t.holmes.paras[0] : null;
            const holmes = own === null ? null : Math.min(own, ...leads.map((id) => this.leadById().get(id).deadline ?? Infinity));
            return { thought: t.id, leads, cards: t.notices, para: t.para, holmes, investigated, scores: investigated !== null && holmes !== null && investigated < holmes };
        });
    }
    /** In aggregate: details investigated, and those before Holmes, out of those he draws attention to at all. */
    noticeScore() {
        const rows = this.noticeScores();
        return { investigated: rows.filter((r) => r.investigated !== null).length, scored: rows.filter((r) => r.scores).length, possible: rows.filter((r) => r.holmes !== null).length, of: rows.length };
    }

    /**
     * The exceptions the annotation counts (thoughts with `raises`): each thought with Holmes's
     * paragraph (null if he never takes it up), where the player first raised one of its exceptions against its
     * inference (a reservation or a defeat; null if not), and whether that was before Holmes's (it scores). Nothing
     * counts in Trivial.
     */
    raiseScores() {
        return (this.model.data.thoughts ?? []).filter((t) => t.raises?.length).map((t) => {
            const at = [...this.raised.values()].filter((r) => t.raises.some((x) => x.target === r.id && x.exception === r.exception)).map((r) => r.para);
            const raised = this.autoSolves() || !at.length ? null : Math.min(...at);
            const holmes = t.holmes && !t.holmes.never && t.holmes.paras?.length ? t.holmes.paras[0] : null;
            return { thought: t.id, raises: t.raises, para: t.para, holmes, raised, scores: raised !== null && holmes !== null && raised < holmes };
        });
    }
    /** In aggregate: steps seen through, and those before Holmes, out of those he takes apart. */
    raiseScore() {
        const rows = this.raiseScores();
        return { raised: rows.filter((r) => r.raised !== null).length, scored: rows.filter((r) => r.scores).length, possible: rows.filter((r) => r.holmes !== null).length, of: rows.length };
    }

    // ---------- inferences ----------
    /** The inferences the player holds (built, stated to them, or in Trivial worked out for them). */
    heldInferences() { return [...this.inferences.filter((k) => this.knows(k.id)).map((k) => k.id), ...this.concluded.map((c) => c.id).filter((id) => this.knows(id))]; }
    /** The applied rules the player holds. */
    heldApplied() { return this.applied.map((a) => a.id).filter((id) => this.knows(id)); }
    howHeld(id) { return this.inferenceHow.get(id) ?? null; }

    /** What the player must connect to build an inference: its premises, or (background implicit) its clues. */
    connectSet(id) {
        const ps = this.inferenceById.get(id).premises;
        if (this.connect === INF_CONNECT) return ps;
        const clues = ps.filter((x) => this.model.cards.get(x)?.section !== 'rules');
        return clues.length ? clues : ps;
    }

    /** What an inference's conclusion is about (CONCLUSION_KINDS keys). */
    conclusionKinds(id) {
        const out = new Set();
        const walk = (f) => {
            if (f.implies) return walk(f.implies[1]);
            if (f.and) return f.and.forEach(walk);
            // A relation term ({rel: [name, ...args]}) speaks of the questions among its arguments.
            for (const x of [...slotsIn(f)].flatMap((y) => (y?.rel ? y.rel.slice(1).filter((a) => this.model.slots.has(a)) : [y]))) {
                const sl = this.model.slots.get(x);
                out.add(KIND_OF_FACET[sl.facet] ?? (sl.domain.length === 2 && sl.domain.includes('true') ? 'whether' : 'what'));
            }
            return null;
        };
        walk(this.inferenceById.get(id).formula);
        return [...out];
    }

    /**
     * Inferences the player could build now and has not: everything they must connect is in hand. (Outside
     * Trivial. Background implicit: a background premise not yet known still blocks it.)
     */
    buildable() {
        if (this.autoSolves()) return [];
        return this.inferences.filter((k) => !k.implicit && !this.knows(k.id) && k.premises.every((x) => this.knows(x))).map((k) => k.id);
    }

    /**
     * Propose an inference from the connected cards (`cards`, held). Builds every inference the connection
     * completes; otherwise says whether it is onto something. Hard: `kind` (CONCLUSION_KINDS) names what the
     * conclusion is about, and must match. Only inferences whose connections are all in hand count, so nothing
     * the player has not met is hinted at.
     * Returns {built: [ids], onto: bool, more: n (fewest further connections), lacking: bool (complete, but a
     *   background fact it needs is not known yet), wrongKind: bool, needsKind: bool}.
     */
    propose(cards, kind = null) {
        this.moved = true;
        const S = new Set(cards.filter((x) => this.knows(x)));
        const out = { built: [], onto: false, more: 0, lacking: false, wrongKind: false, needsKind: false };
        if (!S.size || this.autoSolves()) return out;
        let more = Infinity;
        for (const k of this.inferences) {
            if (this.knows(k.id)) continue;
            const need = this.connectSet(k.id);
            if (![...S].every((x) => k.premises.includes(x)) || !need.every((x) => this.knows(x))) continue;
            const missing = need.filter((x) => !S.has(x));
            if (missing.length) { more = Math.min(more, missing.length); continue; }
            if (!k.premises.every((x) => this.knows(x))) { out.lacking = true; continue; }
            if (this.opts.kind === 'on') {
                if (!kind) { out.needsKind = true; continue; }
                if (!this.conclusionKinds(k.id).includes(kind)) { out.wrongKind = true; continue; }
            }
            this.#unlock(k.id, this.read - 1);
            this.inferenceHow.set(k.id, { how: 'built' });
            out.built.push(k.id);
        }
        if (more < Infinity) { out.onto = true; out.more = more; }
        this.clashCache = null;
        this.costCache = null;
        return out;
    }

    /** The fewest inferences (among those resting on its premises) that give a route step its conclusion. */
    #inferencesFor(step) {
        if (step.inference) return [step.inference]; // a thought's own inference is its step
        const c = step.concludes;
        const formula = c.formula ?? (c.claim ? this.model.cards.get(c.claim)?.asserts : null);
        if (!c.slot && !formula) return null;
        // The step's premises cover an inference whose premises they cover, and up a chain (activeConstraints).
        const known = new Set(step.premises);
        const ids = activeConstraints(this.model, known);
        const fixed = c.slot ? { [c.slot]: c.value } : {};
        const extra = formula ? [{ not: formula }] : [];
        // Inferences last, so the fewest of them are kept.
        const ordered = [...ids.filter((x) => !this.model.constraints.get(x).inference), ...ids.filter((x) => this.model.constraints.get(x).inference)];
        const used = this.model.problem.explainConflict(ordered, fixed, { extra });
        if (!used) return null;
        return [...new Set(used.map((x) => this.model.constraints.get(x).inference).filter(Boolean))];
    }

    /** The inferences Holmes's step needs, or null when it needs none (or cannot be checked). */
    stepInferences(stepId) {
        const needs = this.stepNeeds.get(stepId);
        return needs?.length ? needs : null;
    }

    // ---------- the player's own reasoning (format 0.3) ----------
    /** The event and proposition cards a formula speaks of (dealt along with whatever states the formula); with
     *  `entities`, the entities whose questions it speaks of as well. */
    #spokenOf(formula, entities = false) {
        const sections = entities ? ['events', 'propositions', 'entities'] : ['events', 'propositions'];
        // A state of knowledge speaks of its proposition too: the clue that tells what someone knew deals it.
        const of = (s) => { const sl = this.model.slots.get(s); const t = sl?.track && this.model.stateTracks.get(`${sl.state}|${sl.on}`); return t?.aspect === 'knowledge' ? [sl.on, t.knows] : [sl?.on]; };
        return [...new Set([...slotsOf(formula)].flatMap(of))].filter((o) => sections.includes(this.model.cards.get(o)?.section));
    }

    /** Background facts the player holds that can be applied (they carry a schema or a formula). */
    applicableRules() {
        return (this.model.data.rules ?? []).filter((r) => this.knows(r.id) && (r.schema || r.formula)).map((r) => r.id);
    }

    /** A rule's variables and what each may bind to among the cards the player holds. */
    ruleBindings(ruleId) {
        const rule = this.model.cards.get(ruleId);
        if (!rule?.schema) return {};
        const out = {};
        for (const [v, spec] of Object.entries(rule.schema.vars ?? {})) out[v] = this.model.env.cards(spec).filter((id) => this.knows(id) && !this.hidden.has(id));
        return out;
    }

    /**
     * Apply a background fact to cards: hold its grounded formula as a card the player can cite and doubt.
     * Returns {ok, id, formula, existing?} or {ok: false, error}. The same application twice returns the first.
     */
    applyRule(ruleId, bind = {}, { id = null, para = null } = {}) {
        this.moved = true;
        if (this.autoSolves()) return { ok: false, error: 'the game is working the answers out itself' };
        if (!this.knows(ruleId)) return { ok: false, error: 'you do not hold that fact yet' };
        for (const card of Object.values(bind)) if (!this.knows(card) && !this.model.windows.some((w) => w.id === card)) return { ok: false, error: `you have not met ${card} yet` };
        const key = `${ruleId}|${JSON.stringify(Object.entries(bind).sort())}`;
        const existing = this.applied.find((a) => a.key === key);
        if (existing) return { ok: true, id: existing.id, formula: this.model.cards.get(existing.id).formula, existing: true };
        const res = instantiateRule(this.model, ruleId, bind);
        if (!res.ok) return res;
        const rule = this.model.cards.get(ruleId);
        const cardId = id ?? `a.${ruleId.slice(2)}_${(this.model.dynamicSeq = (this.model.dynamicSeq ?? 0) + 1)}`;
        const bound = Object.entries(bind).map(([v, c]) => `${v} = ${this.nameOf(c)}`).join(', ');
        const label = `${rule.text}${bound ? ` (applied: ${bound})` : ''}`;
        try {
            addDynamic(this.model, { id: cardId, section: 'applied', label, rule: ruleId, bind, premises: res.premises, formula: res.formula, by: 'player' });
        } catch (e) { return { ok: false, error: e.message }; }
        this.dynamicIds.push(cardId);
        this.claimEvents.set(cardId, this.#spokenOf(res.formula));
        const at = para ?? this.read - 1;
        this.applied.push({ id: cardId, key, rule: ruleId, bind, para: at });
        this.#unlock(cardId, at);
        this.inferenceHow.set(cardId, { how: 'applied' });
        // A new card only adds to what is trusted: the clashes found still clash, and are checked again first.
        if (this.clashCache) this.clashCache = { ...this.clashCache, key: null };
        return { ok: true, id: cardId, formula: res.formula };
    }

    /** Take back an applied rule or a concluded inference (and what rested on it lapses with it). */
    retract(id) {
        if (!this.dynamicIds.includes(id)) return false;
        removeDynamic(this.model, id);
        this.dynamicIds = this.dynamicIds.filter((x) => x !== id);
        this.applied = this.applied.filter((a) => a.id !== id);
        this.concluded = this.concluded.filter((c) => c.id !== id);
        this.unlocked.delete(id);
        this.inferenceHow.delete(id);
        this.suspected.delete(id);
        this.clashCache = null;
        this.costCache = null;
        this.bearingCache = null;
        return true;
    }

    /**
     * Draw a conclusion from cited cards. `formula` is a ground formula (a slot's value, a set of values, a
     * proposition…); the cited cards (clues, background facts, applied rules, propositions, inferences), read as
     * the player trusts them, must entail it. On success the conclusion becomes an inference card the player
     * holds (and can cite and doubt), resting on the cited cards that were needed.
     * Returns {ok, id, used, premises, matches: authored inferences this conclusion covers} or
     *   {ok: false, reason} / {ok: false, contradiction: [constraint ids]} / {ok: false, error}.
     */
    conclude(cited, formula, { id = null, label = null, para = null, apply = false } = {}) {
        this.moved = true;
        if (this.autoSolves()) return { ok: false, error: 'the game is working the answers out itself' };
        const S = [...new Set(cited)].filter((x) => this.knows(x));
        if (!S.length) return { ok: false, error: 'cite at least one card you hold' };
        try { for (const s of slotsOf(formula)) if (!this.model.slots.has(s)) throw new Error(`unknown question ${s}`); } catch (e) { return { ok: false, error: e.message }; }
        for (const [slot, v] of literalsIn(formula)) if (slot && !this.model.slots.get(slot).domain.includes(v)) return { ok: false, error: `${v} is no answer to ${slot}` };
        const known = new Set(S);
        // Everything the cited cards switch on, in the player's reading; the player's own cards count when cited.
        // With `apply`, the background facts the cited cards call on, applied as the case applies them (#applications).
        const apps = apply ? this.#applications(S) : [];
        const active = this.#withTies([...activeConstraints(this.model, known, this.#discounted(), { heldInferences: true, kinds: this.doubtKind }).filter((kid) => {
            const k = this.model.constraints.get(kid);
            return k.definition || !k.inference || known.has(k.inference);
        }), ...apps], slotsOf(formula));
        const isApp = new Set(apps);
        const clash = this.model.problem.explainConflict(active);
        if (clash) return { ok: false, contradiction: clash };
        if (this.model.problem.consistent(active, {}, { extra: [{ not: formula }] }).ok) return { ok: false, reason: 'the cards you cite do not settle that' };
        const used = this.model.problem.explainConflict(active, {}, { extra: [{ not: formula }] }) ?? [];
        // An application stands for its rule and the held cards it binds, never for the inference it was authored in.
        const premises = [...new Set(used.map((kid) => this.model.constraints.get(kid)).filter((k) => !k.definition).flatMap((k) => (isApp.has(k.id) ? [k.rule, ...Object.values(k.bind ?? {}).filter((c) => this.knows(c))] : k.inference ? [k.inference] : k.premises)))];
        const cardId = id ?? `k.player_${(this.model.dynamicSeq = (this.model.dynamicSeq ?? 0) + 1)}`;
        const text = label ?? this.readingOf(formula);
        try {
            addDynamic(this.model, { id: cardId, section: 'inferences', label: text, premises: premises.length ? premises : S, formula, by: 'player', pattern: 'player' });
        } catch (e) { return { ok: false, error: e.message }; }
        this.dynamicIds.push(cardId);
        this.claimEvents.set(cardId, this.#spokenOf(formula));
        const at = para ?? this.read - 1;
        this.concluded.push({ id: cardId, cited: S, formula, label: text, para: at });
        this.#unlock(cardId, at);
        this.inferenceHow.set(cardId, { how: 'concluded' });
        // A new card only adds to what is trusted: the clashes found still clash, and are checked again first.
        if (this.clashCache) this.clashCache = { ...this.clashCache, key: null };
        return { ok: true, id: cardId, used, premises, matches: this.conclusionMatches(formula) };
    }

    /**
     * State it yourself: conclude from the connected cards, with the background facts they call on
     * applied for the player. A rule is applied as the case's own inferences apply it (their `rules`), wherever the
     * cards it binds are held and one of them is cited or spoken of by a cited card; the rule must be cited when
     * background is connected, and only held otherwise. Within `budget` ms of solving; past it {ok: false, tooHard}.
     */
    concludeFrom(cards, formula, { budget = 20000 } = {}) {
        if (!this.autoSolves() && !cards.some((x) => this.knows(x))) return { ok: false, error: 'cite at least one card you hold' };
        try {
            return this.#withBudget(budget, () => this.conclude(cards, formula, { apply: true }));
        } catch (e) {
            if (e instanceof OverBudget) return { ok: false, tooHard: true };
            throw e;
        }
    }
    /** The case's rule applications the cited cards call on (constraint ids). */
    #applications(cited) {
        const S = new Set(cited);
        const near = new Set([...S, ...[...S].flatMap((c) => [...(this.claimEvents.get(c) ?? []), ...(this.model.cards.get(c)?.about ?? [])])]);
        const ruleOk = (r) => (this.connect === INF_CONNECT ? S.has(r) : this.knows(r));
        return [...this.model.constraints.values()].filter((k) => k.rule && k.inference && !k.defeated && ruleOk(k.rule)
            && Object.values(k.bind ?? {}).every((c) => !this.model.cards.has(c) || this.knows(c))
            && Object.values(k.bind ?? {}).some((c) => near.has(c))).map((k) => k.id);
    }
    /** Run `fn` with a time budget on the solver: the page's worker or this problem (OverBudget past it). */
    #withBudget(ms, fn) {
        const p = this.model.problem;
        if (p.withBudget) return p.withBudget(ms, fn);
        p.deadline = Date.now() + ms;
        try { return fn(); } finally { p.deadline = null; }
    }

    /** Authored inferences, not yet held, whose formula this conclusion alone entails. */
    conclusionMatches(formula) {
        return this.inferences.filter((k) => !this.knows(k.id) && k.truth !== false
            && !this.model.problem.consistent([], {}, { extra: [formula, { not: this.model.cards.get(k.id).formula }] }).ok).map((k) => k.id);
    }

    /** A plain rendering of a formula, naming cards as the player knows them (the UI may replace this). */
    readingOf(formula) {
        return render(formula, (slot) => {
            const s = this.model.slots.get(slot);
            return s ? `${this.nameOf(s.on)} · ${this.phrase(s.prompt)}` : slot;
        });
    }

    // ---------- background ----------
    /** Can the player ask what they know about this card? (Background 'ask': any card they hold.) */
    canAsk(id) {
        const c = this.model.cards.get(id);
        return this.background === BG_ASK && this.knows(id) && (c.section === 'entities' || c.section === 'events');
    }

    hasAsked(id) { return this.asked.some(([x]) => x === id); }

    /**
     * "What do I know about this?" Recalls the background facts about the card whose subject the story has
     * reached (as 'relevant' would show them); from then on the card goes on recalling the rest as the story
     * reaches them, without asking again. Returns the newly recalled.
     */
    ask(id) {
        if (!this.canAsk(id)) return [];
        if (!this.hasAsked(id)) this.asked.push([id, this.read - 1]);
        const got = (this.rulesOn.get(id) ?? []).filter((r) => !this.knows(r) && this.ruleAt.get(r) < this.read);
        for (const r of got) this.#unlock(r, this.read - 1);
        return got;
    }

    knows(cardId) { return this.unlocked.has(cardId); }
    known() { return new Set(this.unlocked.keys()); }

    questionRaised(qid) {
        const p = this.story.anchors.questions.get(qid);
        return p !== undefined && p < this.read;
    }

    // ---------- scoring ----------
    /** Where Holmes states a step: its thought's Holmes paragraph, or the line of a conclusion he draws. */
    holmesAt(stepId) { return this.story.anchors.steps.get(stepId) ?? null; }

    /** Record the steps the player has newly made by their own reasoning, at the last paragraph read. */
    #noteMade() {
        if (this.moved) {
            // Cleared only once every step is checked: a check handed to the solver's worker comes back here.
            for (const id of this.routeById.keys()) if (!this.madeAt.has(id) && this.#madeByPlayer(id)) this.madeAt.set(id, this.read - 1);
            this.moved = false;
        }
        return this.madeAt;
    }

    /**
     * Holmes's steps (the thoughts) the player can beat him to: each with Holmes's paragraph, the paragraph by
     * which the player made it by their own reasoning (null if not yet), and whether that was before Holmes's
     * paragraph (it scores). Inferences stated, granted or worked out by the game do not count; nor anything in Trivial.
     */
    thoughtScores() {
        const made = this.#noteMade();
        return [...this.routeById.keys()].map((id) => ({ thought: id, holmes: this.holmesAt(id), made: made.get(id) ?? null }))
            .filter((r) => r.holmes !== null).map((r) => ({ ...r, scores: r.made !== null && r.made < r.holmes }));
    }

    /** The score: thoughts made before Holmes's paragraph, out of those he states. */
    score() {
        const rows = this.thoughtScores();
        return { scored: rows.filter((r) => r.scores).length, made: rows.filter((r) => r.made !== null).length, possible: rows.length };
    }

    /** Made by the player's own reasoning: built inferences, their own conclusions and applied rules, their proofs. */
    #madeByPlayer(stepId) {
        if (this.autoSolves()) return false;
        const step = this.routeById.get(stepId);
        const own = (id) => this.knows(id) && !this.suspected.has(id) && ['built', 'concluded', 'applied'].includes(this.inferenceHow.get(id)?.how);
        const needs = this.stepInferences(stepId);
        // An implicit inference (a step no reader notices making) is nobody's: it neither makes a step nor blocks one
        //. At least one of the inferences the step needs must be the player's own.
        const implicit = (id) => this.knows(id) && !this.suspected.has(id) && this.inferenceHow.get(id)?.how === 'implicit';
        if (needs && needs.some(own) && needs.every((id) => own(id) || implicit(id))) return true;
        const c = step.concludes;
        if (c.slot && this.isStruckWithProof(c.slot, c.value)) return true;
        const f = c.slot ? { ne: [c.slot, c.value] } : c.formula;
        if (!f) return false;
        if ([...this.heldInferences(), ...this.heldApplied()].some((id) => own(id) && this.#covers(this.model.cards.get(id).formula, f))) return true;
        // The player's proofs: values proven, or left alone by proven cross-outs (a clue's given value is not theirs).
        const fixed = {};
        for (const [s, m] of this.marks) {
            const v = this.provenValue(s) ?? (() => {
                const left = this.model.slots.get(s).domain.filter((x) => !this.hidden.has(x) && !this.isStruckWithProof(s, x));
                return m.struck.size && left.length === 1 ? left[0] : null;
            })();
            if (v !== null) fixed[s] = v;
        }
        return Object.keys(fixed).length > 0 && !this.model.problem.consistent([], fixed, { extra: [{ not: f }] }).ok;
    }

    /** A reasoning step counts as made once the player has proved its conclusion. */
    stepMade(stepId) {
        const step = this.routeById.get(stepId);
        if (!step) return false;
        // Holmes's step is made once the player holds the inferences it needs (trusting them), or whatever they
        // hold and trust yields its conclusion by any route.
        const needs = this.stepInferences(stepId);
        if (needs && !this.autoSolves() && needs.every((id) => this.knows(id) && !this.suspected.has(id))) return true;
        const c = step.concludes;
        if (c.slot) {
            if (this.isStruckWithProof(c.slot, c.value)) return true;
            const v = this.settled(c.slot);
            if (v !== null && v !== c.value) return true;
        }
        const f = c.slot ? { ne: [c.slot, c.value] } : c.formula ?? this.model.cards.get(c.claim)?.asserts;
        if (!f) return false;
        if (this.#entailedBySettled(f)) return true;
        // A conclusion the player stated (or heard stated) that covers Holmes's: checked formula against formula,
        // which is cheap; the whole-hand entailment is what conclude() does when the player commits to it.
        if (this.autoSolves()) return false;
        return [...this.heldInferences(), ...this.heldApplied()].some((id) => !this.suspected.has(id) && this.#covers(this.model.cards.get(id).formula, f));
    }

    /** Does formula `a` alone entail formula `b`? (A small search over the slots the two mention.) */
    #covers(a, b) {
        if (!a || !b) return false;
        return !this.model.problem.consistent([], {}, { extra: [a, { not: b }] }).ok;
    }

    // ---------- what is known about a card, and when it was learned ----------
    #paraOf(quote) {
        if (!this.paraCache) this.paraCache = new Map();
        if (!this.paraCache.has(quote)) this.paraCache.set(quote, this.story.find(quote)?.para ?? Infinity);
        return this.paraCache.get(quote);
    }

    /** Glosses on a card: with its first mention, or once the reader reaches the gloss's `after` quote. */
    #glossesOn(id, first) {
        const out = [];
        for (const g of this.model.data.glosses ?? []) {
            if (!g.attaches_to.includes(id)) continue;
            const para = g.after ? Math.max(first, this.#paraOf(g.after)) : first;
            if (para < this.read) out.push({ key: g.id, para, kind: 'background', term: g.term, text: g.text, editorial: true });
        }
        return out;
    }

    /**
     * Everything the player has learned about a card, as dated pieces, oldest first:
     * {key, para, kind: 'intro'|'background'|'note'|'clue', text, ...where it came from}.
     * The first mention brings the intro and the background; every later piece is only the new information,
     * with the paragraph and the witness or document it came from.
     */
    info(id) {
        const c = this.model.cards.get(id);
        if (!c || !this.knows(id)) return [];
        const first = this.story.firstAt.get(id) ?? this.unlocked.get(id).para;
        const out = [];
        // What the story said where it first mentions the card: never more than the story has told.
        // (A card spoken of by an early clue may be quoted only from a later line: that line waits to be read.)
        const said = this.story.firstSentence(id);
        if (said && said.para < this.read) out.push({ key: 'mention', para: said.para, kind: 'mention', text: said.text });
        // Later names (and, for events, later descriptions), each from the line of the story that gives it.
        (c.names ?? c.labels ?? []).forEach((n, i) => {
            if (i === 0 || n.editorial) return;
            const para = Math.max(first, this.#paraOf(n.source[0]));
            const hit = this.story.find(n.source[0]);
            const quote = hit ? this.story.sentenceAround(hit.para, hit.start, hit.end) : n.source[0];
            if (para < this.read) out.push({ key: `name${i}`, para, kind: 'name', text: n.name ?? n.label, quote, event: c.section === 'events' });
        });
        if (c.section === 'entities') {
            out.push(...this.#glossesOn(id, first));
            // Traits: plain properties a rule may range over, shown like a gloss, with the line that gives them.
            for (const t of c.traits ?? []) {
                const para = Math.max(first, this.#paraOf(t.source[0]));
                if (para < this.read) out.push({ key: `trait.${t.id}`, para, kind: 'background', term: t.term, text: t.text, trait: t.id, quote: t.source[0] });
            }
            for (const r of this.rulesOn.get(id) ?? []) {
                if (!this.knows(r)) continue;
                const at = Math.max(first, this.unlocked.get(r).para);
                out.push({ key: r, para: at, kind: 'background', text: this.model.cards.get(r).text, card: r });
                // Its exceptions: with it, or from their own line, whichever is later.
                (this.model.cards.get(r).unless ?? []).forEach((u, i) => {
                    const para = Math.max(at, u.source?.length ? this.#paraOf(u.source[0]) : -1);
                    if (para < this.read) out.push({ key: `${r}|unless${i}`, para, kind: 'exception', text: u.text ?? u, card: r, ...(u.id ? { exception: u.id } : {}), ...(u.source ? { quote: u.source[0] } : {}) });
                });
            }
            (c.notes ?? []).forEach((n, i) => {
                const para = Math.max(first, this.#paraOf(n.source[0]));
                if (para < this.read) out.push({ key: `note${i}`, para, kind: 'note', text: n.text, quote: n.source[0] });
            });
        }
        if (c.section !== 'entities') out.push(...this.#glossesOn(id, first));
        for (const k of this.model.data.claims ?? []) {
            if (k.derived || !this.knows(k.id) || k.id === id) continue;
            const relevant = (k.about ?? []).includes(id) || (this.claimEvents.get(k.id) ?? []).includes(id);
            if (!relevant) continue;
            k.attested.forEach((a, i) => {
                const para = this.#paraOf(a.source[0]);
                if (para < this.read) out.push({ key: `${k.id}#${i}`, para, kind: 'clue', claim: k.id, text: k.text, via: a.via, by: a.by, to: a.to, quote: a.source[0], at: this.unlocked.get(k.id).at });
            });
        }
        if (c.section === 'claims') {
            c.attested.forEach((a, i) => {
                const para = this.#paraOf(a.source[0]);
                if (para < this.read) out.push({ key: `att${i}`, para, kind: 'attestation', via: a.via, by: a.by, to: a.to, quote: a.source[0] });
            });
        }
        return out.sort((a, b) => a.para - b.para);
    }

    /**
     * The name a card goes by now: the latest of its `names` (entities) or `labels` (events) whose line of the
     * story has been read. Never the case's own `name`/`label`, which may know more than the reader does.
     */
    nameOf(id) {
        const c = this.model.cards.get(id);
        if (!c) return id;
        if (['claims', 'rules', 'propositions', 'applied', 'inferences'].includes(c.section)) return c.text;
        if (c.section === 'glosses') return c.term;
        const list = c.names ?? c.labels ?? [];
        let cur = list[0];
        for (const n of list) if (n.editorial || this.#paraOf(n.source[0]) < this.read) cur = n;
        return cur ? cur.name ?? cur.label : id;
    }

    /**
     * Fill a question's {card} placeholders with what the story calls each card so far ("Who killed {straker}?"
     * reads "Who killed the trainer?" until the story names him). A leading article is lower-cased mid-sentence.
     */
    phrase(template) {
        return template.replace(/\{([a-z0-9_.]+)\}/g, (m, id, at) => {
            const name = this.nameOf(id);
            return at > 0 ? name.replace(/^(The|A|An) /, (a) => a.toLowerCase()) : name;
        });
    }

    questionText(q) { return this.phrase(q.text); }
    promptOf(slotId) { return this.phrase(this.model.slots.get(slotId).prompt); }

    /** Has this piece arrived since the player last looked at the card? */
    isNew(id, item) {
        const seen = this.lastSeen.get(id);
        if (!seen) return true;
        if (item.para >= seen.read) return true;
        return item.at !== undefined && item.at >= seen.seq;
    }

    hasNew(id) {
        return !this.lastSeen.has(id) || this.info(id).some((it) => this.isNew(id, it));
    }

    markSeen(id) {
        this.lastSeen.set(id, { read: this.read, seq: this.seq });
    }

    // ---------- slots ----------
    /**
     * A question shows only once the story has raised it: it belongs to an event the player holds, asks who a
     * placeholder really is, asks whether a held statement is true, is spoken of by a held clue, is a case
     * question the story has raised, or Holmes has reached the point where he settles it.
     */
    slotVisible(slotId) {
        const s = this.model.slots.get(slotId);
        if (!s || !this.knows(s.on)) return false;
        const owner = this.model.cards.get(s.on);
        // An event's own facets (who, what, where, when) show with it; a question declared on it (why was it done?)
        // waits, like any other, until the story raises it.
        const declared = this.declaredSlots ?? (this.declaredSlots = new Set((this.model.data.slots ?? []).map((x) => x.id)));
        // A state's question names its time window, whose label may describe what happened then: not before the
        // story reaches that window (as for a window offered as an answer).
        if (s.track) {
            const w = (this.windowById ?? (this.windowById = new Map(this.model.windows.map((x) => [x.id, x])))).get(s.root);
            if (w?.reveal && this.#paraOf(w.reveal) >= this.read) return false;
            if (s.splitBy.some((e) => !this.knows(e))) return false; // a part of a window names the events that split it
        }
        // An order question (before or after a splitting event) waits to be raised, like a declared one.
        if ((owner.section === 'events' && !declared.has(slotId) && s.facet !== 'relation' && s.facet !== 'order') || (owner.section === 'claims' && s.facet !== 'truth') || s.facet === 'identity') return true;
        if (!this.slotRaisers) {
            this.slotRaisers = new Map();
            const add = (slot, test) => {
                if (!this.slotRaisers.has(slot)) this.slotRaisers.set(slot, []);
                this.slotRaisers.get(slot).push(test);
            };
            // A held clue raises what it speaks of, except what it simply fills in (that shows once it is doubted:
            // "he is an honest servant" asks nothing until the player wonders whether he was).
            for (const c of this.model.data.claims ?? []) {
                const asserts = this.model.cards.get(c.id)?.asserts;
                if (c.derived || !asserts) continue;
                add(`${c.id}.truth`, () => this.suspected.has(c.id));
                const conjuncts = (f) => (f.and ? f.and.flatMap(conjuncts) : [f]);
                const fills = new Set(conjuncts(asserts).filter((f) => f.eq).map((f) => f.eq[0]));
                for (const x of slotsIn(asserts)) add(x, fills.has(x) ? () => this.knows(c.id) && this.suspected.has(c.id) : () => this.knows(c.id));
            }
            // A held inference raises what it speaks of, as a clue does; its "Does it hold?" once doubted.
            for (const k of this.inferences) {
                add(`${k.id}.truth`, () => this.suspected.has(k.id));
                for (const x of slotsIn(this.model.cards.get(k.id).formula)) add(x, () => this.knows(k.id));
            }
            for (const q of this.model.data.questions ?? []) add(q.slot, () => this.questionRaised(q.id));
            for (const [para, steps] of this.story.gates ?? new Map()) {
                for (const id of steps) {
                    const c = this.routeById.get(id).concludes;
                    const slot = c.slot ?? c.formula?.eq?.[0];
                    if (slot) add(slot, () => para <= this.read);
                }
            }
        }
        return (this.slotRaisers.get(slotId) ?? []).some((t) => t());
    }

    visibleSlots() { return [...this.model.slots.values()].filter((s) => this.slotVisible(s.id)); }
    slotsOn(cardId) { return [...this.model.slots.values()].filter((s) => s.on === cardId && this.slotVisible(s.id)); }

    /** A listed answer must be something the story has already put in front of the player. */
    offered(slot, v) {
        const s = this.model.slots.get(slot);
        // A time window is an answer only once the story has reached it (its `reveal` line): its very label can
        // describe what happened ("after 1 a.m. — the blow").
        const w = this.windowById?.get(v) ?? (this.windowById = new Map(this.model.windows.map((x) => [x.id, x]))).get(v);
        if (w?.reveal && this.#paraOf(w.reveal) >= this.read) return false;
        if (s.reveal?.[v]) {
            if (!this.revealCache) this.revealCache = new Map();
            const key = `${slot}|${v}`;
            if (!this.revealCache.has(key)) this.revealCache.set(key, this.story.find(s.reveal[v])?.para ?? Infinity);
            if (this.revealCache.get(key) >= this.read) return false;
        }
        return v === s.on || !this.model.cards.has(v) || this.knows(v);
    }

    /** Could the story still bring answers to this question that are not on offer yet (a time, a person)? */
    moreToCome(slot) {
        return this.model.slots.get(slot).domain.some((v) => !this.offered(slot, v) && !this.hidden.has(v));
    }

    #mark(slot) {
        if (!this.marks.has(slot)) this.marks.set(slot, { listed: this.proposing() ? new Set() : null, struck: new Map(), proven: null, circled: new Set() });
        return this.marks.get(slot);
    }

    /** The values the player is still considering for a slot. */
    pencil(slot) {
        const m = this.marks.get(slot);
        if (this.provenValue(slot) !== null) return [this.provenValue(slot)];
        if (this.autoSolves()) return this.trivialValues(slot).filter((v) => this.offered(slot, v));
        const g = this.given(slot);
        if (g) return [g.value];
        const s = this.model.slots.get(slot);
        const base = m?.listed ? [...m.listed] : this.proposing() ? [] : s.domain;
        // Never list a card the story has not shown the player yet: that would give it away.
        return base.filter((v) => (!m?.struck.has(v) || this.strikeLapsed(slot, v)) && this.offered(slot, v));
    }

    /** Hard mode: propose a candidate. Refused when it is the wrong kind of thing for the slot. */
    addCandidate(slot, value) {
        if (!this.shapeFits(slot, value)) return { ok: false, why: 'shape' };
        if (!this.offered(slot, value)) return { ok: false, why: 'unknown' };
        const m = this.#mark(slot);
        if (!m.listed) m.listed = new Set();
        m.listed.add(value);
        return { ok: true };
    }

    removeCandidate(slot, value) {
        this.marks.get(slot)?.listed?.delete(value);
    }

    /**
     * Cross a value out. Pencil (Easy): a plain mark. Checked (Medium and Hard): only if what the player holds and trusts
     * (clues and inferences, with any clash set aside) rules it out; the proof records what it rests on, and
     * lapses if the player later doubts one of those.
     */
    strike(slot, value) {
        this.moved = true;
        const m = this.#mark(slot);
        if (this.opts.crossOut === 'pencil') {
            m.struck.set(value, {});
            return { ok: true, proof: false };
        }
        const res = this.checkElimination(slot, value);
        if (res.ok) m.struck.set(value, { cited: true, used: res.used });
        return { ...res, proof: res.ok };
    }

    unstrike(slot, value) { this.marks.get(slot)?.struck.delete(value); }

    /** Circle a value: the player's own pick among the answers. A mark only; it proves and rules out nothing. */
    circle(slot, value) { this.#mark(slot).circled.add(value); }
    uncircle(slot, value) { this.marks.get(slot)?.circled.delete(value); }
    isCircled(slot, value) { return !!this.marks.get(slot)?.circled.has(value); }
    isStruckWithProof(slot, value) {
        const st = this.marks.get(slot)?.struck.get(value);
        return !!st?.cited && !this.lapsedBy(st.used).length;
    }
    /** Struck with a proof that rested on a claim the player has since doubted. */
    strikeLapsed(slot, value) {
        const st = this.marks.get(slot)?.struck.get(value);
        return !!st?.cited && this.lapsedBy(st.used).length > 0;
    }
    provenValue(slot) {
        const p = this.marks.get(slot)?.proven;
        return p && !this.lapsedBy(p.used).length ? p.value : null;
    }
    proofLapsed(slot) {
        const p = this.marks.get(slot)?.proven;
        return !!p && this.lapsedBy(p.used).length > 0;
    }

    /** Prove a value outright: what the player holds and trusts must leave nothing else possible. */
    prove(slot, value) {
        this.moved = true;
        const res = this.checkConclusion({ eq: [slot, value] });
        if (res.ok) this.#mark(slot).proven = { value, cited: true, used: res.used };
        return res;
    }

    unprove(slot) {
        const m = this.marks.get(slot);
        if (m) m.proven = null;
    }

    /** Trusted claims that fill this slot with something other than what the player proved. */
    givenClash(slot) {
        const v = this.provenValue(slot);
        if (v === null) return [];
        return (this.givers.get(slot) ?? []).filter((g) => this.knows(g.claim) && !this.suspected.has(g.claim) && g.value !== v).map((g) => g.claim);
    }

    /** The held clue that hands this slot its value, if any. */
    given(slot) {
        return (this.givers.get(slot) ?? []).find((g) => this.knows(g.claim) && !this.suspected.has(g.claim)) ?? null;
    }

    /** Settled = given by a clue, proven, or every other value struck with a proof. */
    settled(slot) {
        // A proof outranks a given: when they disagree, the player is shown the clash (givenClash).
        if (this.provenValue(slot) !== null) return this.provenValue(slot);
        if (this.autoSolves()) {
            const left = this.trivialValues(slot);
            return left.length === 1 ? left[0] : null;
        }
        const g = this.given(slot);
        if (g) return g.value;
        const s = this.model.slots.get(slot);
        // A card left out of the game is no answer the player has to rule out.
        const left = s.domain.filter((v) => !this.hidden.has(v) && !this.isStruckWithProof(slot, v));
        return left.length === 1 ? left[0] : null;
    }

    // ---------- checking ----------
    /** Does everything the player holds and trusts rule `value` out of `slot`? {ok, used} or {ok: false, reason}. */
    checkElimination(slot, value) {
        return this.#checkAgainstAll({ [slot]: value }, []);
    }

    /** Does everything the player holds and trusts make `formula` hold? */
    checkConclusion(formula) {
        return this.#checkAgainstAll({}, [{ not: formula }]);
    }

    /**
     * The world's ties for the things whose states these slots are (a check about a state needs them, though no card
     * the player holds speaks of that thing's states), added to `active`.
     */
    #withTies(active, slots) {
        const things = new Set([...slots].map((s) => this.model.slots.get(s)).filter((sl) => sl?.track).map((sl) => sl.on));
        if (!things.size) return active;
        const have = new Set(active);
        return [...active, ...[...this.model.constraints.values()].filter((k) => k.world && things.has(k.thing) && !have.has(k.id)).map((k) => k.id)];
    }

    #checkAgainstAll(fixed, extra) {
        const active = this.#withTies(this.workingConstraints(), [...Object.keys(fixed), ...extra.flatMap((f) => [...slotsOf(f)])]);
        // Only the questions tied to the answer or the formula need searching: what is held is consistent already.
        if (this.model.problem.consistent(active, fixed, { extra, focus: true }).ok) return { ok: false, reason: 'nothing you hold and trust rules it out yet' };
        return { ok: true, used: this.model.problem.explainConflict(active, fixed, { extra }) };
    }

    shapeFits(slot, value) { return this.model.slots.get(slot).domain.includes(value); }

    /** Could `value` fill `slot`? Trivial checks the held clues; Easy and Hard only the type. */
    plausible(slot, value) {
        if (!this.shapeFits(slot, value)) return { plausible: false, why: 'shape' };
        if (!this.assisted()) return { plausible: true, why: 'shape only' };
        // Judged against what the player trusts, setting aside the claims caught in a clash: a clash elsewhere
        // says nothing about this answer.
        const active = this.#withTies(this.workingConstraints(), [slot]);
        const aside = this.clashes().length;
        if (this.model.problem.consistent(active, { [slot]: value }, { focus: true }).ok) return { plausible: true, aside };
        return { plausible: false, why: 'clues', aside, conflict: this.model.problem.explainConflict(active, { [slot]: value }) };
    }

    /** The game checks answers against the clues for the player (Trivial outright; greying on). */
    assisted() { return this.autoSolves() || this.helps('greying'); }

    /**
     * Trivial: every value the held clues allow, read the way the case reads them (a statement the case knows to
     * be false is not taken at its word), so nothing misleads. Cached until the player holds more.
     */
    autoValues(slot) {
        const key = this.unlocked.size;
        if (this.autoKey !== key) {
            // Everything at once: one pass per group of linked questions is far cheaper than one per question.
            const active = activeConstraints(this.model, this.known()).filter((id) => !this.model.constraints.get(id).derived);
            this.autoCache = this.model.problem.allCandidates(active, [...this.model.slots.keys()]);
            this.autoKey = key; // after: a check handed to the solver's worker comes back here to fill it
        }
        return this.autoCache.get(slot) ?? this.model.slots.get(slot).domain;
    }

    /** Trivial: what is still possible, at the chosen pace. */
    trivialValues(slot) {
        if (this.autoPace === AUTO_LOGIC) return this.autoValues(slot);
        return this.slotDomain(slot).filter((v) => !this.holmesReasons(slot, v).length);
    }

    slotDomain(slot) { return this.model.slots.get(slot).domain; }

    /** A deduction counts as made once the story has told it. */
    stepTold(stepId) {
        const at = this.story.anchors.steps.get(stepId) ?? [...(this.story.gates ?? [])].find(([, ids]) => ids.has(stepId))?.[0];
        return at !== undefined && at < this.read;
    }

    /**
     * Trivial at Holmes's pace: what rules `value` out so far — a held statement of the narrator's that gives the
     * slot another value ({claim}), or a deduction of Holmes's the story has told that excludes it ({step}).
     */
    holmesReasons(slot, value) {
        const out = [];
        for (const g of this.statedBy.get(slot) ?? []) if (this.knows(g.claim) && g.value !== value) out.push({ claim: g.claim });
        for (const step of this.model.data.route ?? []) {
            const c = step.concludes;
            if (!this.stepTold(step.id)) continue;
            if (c.slot === slot && c.value === value) out.push({ step: step.id });
            else if (c.formula && evaluate(c.formula, new Map([[slot, value]]), this.model.timeOrder) === false) out.push({ step: step.id });
        }
        return out;
    }

    /**
     * Trivial: why a value is ruled out. At Holmes's pace: the statements and told deductions that exclude it; as
     * soon as the clues allow: the fewest held clues that exclude it (the case's reading). Returns [{text}].
     */
    whyNot(slot, value) {
        if (this.autoPace === AUTO_HOLMES) {
            return this.holmesReasons(slot, value).map((r) => (r.claim
                ? { text: `The story says: ${this.model.cards.get(r.claim).text}` }
                : this.routeById.get(r.step).source ? { text: `Holmes: “${this.routeById.get(r.step).source[0].replace(/\s+/g, ' ')}”` }
                    : { text: `Holmes: ${this.model.constraints.get(this.routeById.get(r.step).inference)?.label ?? ''}` }));
        }
        const active = activeConstraints(this.model, this.known()).filter((id) => !this.model.constraints.get(id).derived);
        return (this.model.problem.explainConflict(active, { [slot]: value }) ?? []).map((k) => ({ text: this.model.constraints.get(k).label }));
    }

    /**
     * Easy's automatic list: every value the held clues still allow (as the player reads them), setting aside the
     * claims caught in a clash; otherwise one clash anywhere would leave nothing open anywhere.
     */
    openValues(slot) {
        return this.model.problem.candidates(this.workingConstraints(), slot);
    }

    /**
     * The clashes among what the player trusts: minimal sets of active clues that cannot all hold, found one at a
     * time, each set aside (its claims read as doubted) before looking for the next. Claims are tried last, so a
     * clash rests on as light a member as it can. Cached, and incremental: a clash whose clues are all still active
     * still clashes, so only new ones are searched for. Each: {ids, claims, aside, why}: `aside` the cards set
     * aside, `why` their class (CLASH_CLASSES), `tie` when more than one weighed least.
     */
    clashes() {
        const active = this.activeConstraints();
        const key = active.join('|');
        if (this.clashCache?.key === key) return this.clashCache.list;
        const w = this.#weigher();
        const list = [];
        let set = [...active];
        const setAside = (c) => {
            const { least, gone, rest } = w.breakOne(c.ids, set);
            c.aside = gone;
            c.why = least ? CLASH_CLASSES[w.weight(least)[0]] : null;
            c.tie = gone.length > 1;
            set = rest;
        };
        for (const c of this.clashCache?.list ?? []) {
            if (c.ids.every((id) => set.includes(id))) { c.claims ??= [...new Set(c.ids.map(w.ownerOf).filter(Boolean))]; list.push(c); setAside(c); }
        }
        while (!this.model.problem.consistent(set).ok) {
            const ids = this.model.problem.explainConflict(w.order(set));
            const c = { ids, claims: [...new Set(ids.map(w.ownerOf).filter(Boolean))] };
            list.push(c);
            setAside(c);
            const k = ids.join('|');
            if (!this.clashLog.some((x) => x.join('|') === k)) this.clashLog.push(ids);
        }
        this.clashCache = { key, list, working: set };
        return list;
    }

    /**
     * The clash weighing, shared by clashes() and scenarioCost(). Doubtable: a trusted clue or
     * inference. A rule application counts as part of its inference (a character's step the true story
     * defeats is false): caught in a clash, it is set aside with the inference, at the inference's weight.
     *   order(set): the members to search, the heaviest tried first and the lightest last, so a clash rests on as light
     *     a member as it can;
     *   breakOne(ids, set): one member is enough to break a minimal clash: the lightest goes, and on a tie every tied
     *     member (the game has no ground to choose between them). A card set aside goes whole: its trusted reading
     *     and its rule applications; a claim is read as doubted instead. Returns {least, gone, rest}.
     */
    #weigher() {
        const ownerOf = (id) => trustedClaim(this.model, id) ?? this.model.constraints.get(id).doubt_with ?? null;
        const weights = new Map();
        const weight = (id) => {
            if (!weights.has(id)) weights.set(id, this.#clashWeight(ownerOf(id), this.model.constraints.get(id).inference));
            return weights.get(id);
        };
        const lighter = (a, b) => weight(a)[0] - weight(b)[0] || weight(a)[1] - weight(b)[1];
        const order = (set) => [...set.filter((id) => !ownerOf(id)), ...set.filter(ownerOf).sort((a, b) => lighter(b, a))];
        const breakOne = (ids, set) => {
            const doubtable = ids.filter(ownerOf);
            const least = doubtable.reduce((m, id) => (m === null || lighter(id, m) < 0 ? id : m), null);
            const drop = new Set(doubtable.length ? doubtable.filter((id) => lighter(id, least) === 0) : ids);
            const gone = new Set([...drop].map(ownerOf).filter(Boolean));
            const rest = set.filter((id) => !drop.has(id) && !gone.has(ownerOf(id)));
            for (const claim of gone) {
                const doubted = this.model.claimForms.get(claim)?.doubted;
                if (doubted && !rest.includes(doubted)) rest.push(doubted);
            }
            return { least, gone: [...gone], rest };
        };
        return { ownerOf, weight, order, breakOne };
    }

    /**
     * How much a card caught in a clash weighs: [class, within it], lightest given up first. Never by whether it is true, only by what the player can see:
     *   0 an inference someone other than Holmes stated (the police's, Gregory's);
     *   1 an inference of the player's or Holmes's that applies a heuristic (a rule of thumb, held without ground);
     *   2 a clue: by how it was told, someone's word (or their inference stated as fact), then a report, then an
     *     admission, then what was seen, found or written;
     *   3 the player's or Holmes's other inferences.
     */
    #clashWeight(owner, inference) {
        const card = this.model.cards.get(owner);
        if (!inference) return [2, Math.max(0, ...(card?.attested ?? []).map((a) => CLASH_TOLD[a.via] ?? 3))];
        const how = this.inferenceHow.get(inference);
        if (how?.how === 'stated' && how.by !== 'holmes') return [0, 0];
        const rules = card?.section === 'applied' ? [card.rule] : (card?.rules ?? []).map((r) => r.rule);
        return [rules.some((r) => this.model.cards.get(r)?.strength === 'heuristic') ? 1 : 3, 0];
    }

    /** What the player trusts, with the claims caught in a clash set aside (read as doubted). */
    workingConstraints() {
        this.clashes();
        return this.clashCache.working;
    }

    /**
     * Clashes the player has met that no longer stand because they doubted one of its claims: {ids, claims,
     * doubted}. (A clash whose clue the player has not reached again, after a reload of an earlier point, is left out.)
     */
    resolvedClashes() {
        const current = new Set(this.clashes().map((c) => c.ids.join('|')));
        const out = [];
        for (const ids of this.clashLog) {
            if (current.has(ids.join('|'))) continue;
            const claims = [...new Set(ids.map((id) => this.model.constraints.get(id)?.from_claim).filter(Boolean))];
            const doubted = claims.filter((c) => this.suspected.has(c));
            if (doubted.length) out.push({ ids, claims, doubted });
        }
        return out;
    }

    /** A clash replayed as a chain of steps (see Problem.steps), optionally starting from an assumed answer. */
    chain(ids, fixed = {}) {
        return this.model.problem.steps(ids, fixed);
    }

    activeConstraints() {
        return activeConstraints(this.model, this.known(), this.#discounted(), { heldInferences: !this.autoSolves(), kinds: this.doubtKind }).filter((id) => !this.model.constraints.get(id).derived);
    }

    /** Clues the player trusts that cannot all be true (a minimal set), or null. Trivial shows it. */
    contradiction() {
        return this.clashes()[0]?.ids ?? null;
    }

    #entailedBySettled(formula) {
        if (!formula) return false;
        const fixed = {};
        for (const s of this.model.slots.keys()) {
            if (!this.marks.has(s) && !this.givers.has(s)) continue;
            const v = this.settled(s);
            if (v !== null) fixed[s] = v;
        }
        return !this.model.problem.consistent([], fixed, { extra: [{ not: formula }] }).ok;
    }

    // ---------- theories ----------
    addTheory(label, assignment = {}) {
        // Unique even for two theories made in the same millisecond.
        let id = `t.player_${Date.now().toString(36)}`;
        for (let n = 2; this.theories.some((t) => t.id === id); n++) id = `t.player_${Date.now().toString(36)}_${n}`;
        this.theories.push({ id, label, assignment });
        return id;
    }

    checkTheory(theory) {
        const conflict = this.model.problem.explainConflict(this.activeConstraints(), theory.assignment);
        return { fits: !conflict, conflict };
    }

    /**
     * What a scenario must disbelieve: its answers held fast, the clashes they make with what
     * the player trusts (the clashes among it set aside first) broken as clashes() breaks them, until what is left
     * fits. Each item: {cards, why (CLASH_CLASSES), told (a clue's: testimony, report, admission or seen)}. `atOdds`
     * when it must give up the player's own (or Holmes's) reasoning, or something seen, found or written; `refuted`
     * when the answers cannot hold whatever is set aside. Never by truth. Cached while the working set stands.
     */
    scenarioCost(theory, { extra = [] } = {}) {
        const working = this.workingConstraints();
        const fixed = theory.assignment ?? {};
        const wkey = working.join('|');
        if (this.costCache?.key !== wkey) this.costCache = { key: wkey, map: new Map() };
        const key = JSON.stringify([fixed, extra]);
        if (this.costCache.map.has(key)) return this.costCache.map.get(key);
        const w = this.#weigher();
        let set = [...working];
        const items = [];
        let refuted = false;
        while (!this.model.problem.consistent(set, fixed, { extra }).ok) {
            const ids = this.model.problem.explainConflict(w.order(set), fixed, { extra });
            if (!ids?.some(w.ownerOf)) { refuted = true; break; }
            const { least, gone, rest } = w.breakOne(ids, set);
            const [cls, within] = w.weight(least);
            items.push({ cards: gone, why: CLASH_CLASSES[cls], ...(CLASH_CLASSES[cls] === 'statement' ? { told: COST_TOLD[within] } : {}) });
            set = rest;
        }
        const res = { items, refuted, atOdds: refuted || items.some((i) => i.why === 'inference' || i.told === 'seen') };
        // What is left once the cost is paid: what the scenario's residue is read against.
        Object.defineProperty(res, 'rest', { value: set });
        this.costCache.map.set(key, res);
        return res;
    }

    /**
     * A theory's assumed answers (C2, the patches of `t58.4`): those nothing the player holds
     * and trusts gives, since the working set leaves them open (one it contradicts is in the cost instead). An answer that explains a puzzle this way takes it
     * out of the tray on the theory's word alone. Cached while the working set stands.
     */
    assumedAnswers(theory) {
        const working = this.workingConstraints();
        const wkey = working.join('|');
        if (this.costCache?.key !== wkey) this.costCache = { key: wkey, map: new Map() };
        const out = [];
        for (const [s, v] of Object.entries(theory.assignment ?? {})) {
            // A statement the player holds and trusts gives its own truth.
            const slot = this.model.slots.get(s);
            if (slot?.facet === 'truth' && v === 'true' && this.knows(slot.on) && !this.isSuspected(slot.on)) continue;
            const key = `assumed#${s}=${v}`;
            let assumed = this.costCache.map.get(key);
            if (assumed === undefined) {
                // Not given (what is held leaves it open), and not against what is held (that is the cost's).
                assumed = this.model.problem.consistent(working, {}, { extra: [{ ne: [s, v] }] }).ok && this.model.problem.consistent(working, { [s]: v }).ok;
                this.costCache.map.set(key, assumed);
            }
            if (assumed) out.push({ slot: s, value: v });
        }
        return out;
    }

    /**
     * The puzzles the player has met: on Easy (and Trivial), once its cards are held and its
     * thought's paragraph is read; otherwise once the player has marked one of its cards important, or investigates
     * (or investigated) a lead that needs one, or filed one that is an absence (filing it is the noticing).
     */
    metPuzzles() {
        const leadCards = new Set([...this.leadById().values()].filter((l) => this.investigatedAt(l.id) !== null).flatMap((l) => l.needs ?? []));
        const paraOf = new Map((this.model.data.thoughts ?? []).map((t) => [t.id, t.para]));
        return (this.model.data.puzzles ?? []).filter((pz) => (this.assisted()
            ? pz.cards.every((c) => this.knows(c)) && this.read > (paraOf.get(pz.thought) ?? 0)
            : pz.cards.some((c) => this.important.has(c) || leadCards.has(c) || (this.knows(c) && (this.model.cards.get(c)?.attested ?? []).some((a) => a.via === 'absence')))));
    }

    /**
     * What a scenario explains and leaves over among the puzzles met: it explains one when its answers, with the facts
     * left once its cost is paid, entail one of the puzzle's explanations. The facts are the clues the player trusts
     * and the world's ties, not inferences: a story explains an oddity by what it says happened, not by the player's
     * (or Holmes's) reasoning about which story is true, which would lend every story the same explanations.
     * {explained: [{puzzle, by (the explanation's index)}], residue: [puzzle ids]}. Cached with the cost.
     */
    residue(theory, { extra = [] } = {}) {
        const cost = this.scenarioCost(theory, { extra });
        const facts = cost.rest.filter((id) => !this.model.constraints.get(id)?.inference);
        const fixed = theory.assignment ?? {};
        const out = { explained: [], residue: [] };
        for (const pz of this.metPuzzles()) {
            const key = `residue#${pz.id}#${JSON.stringify([fixed, extra])}`;
            let by = this.costCache.map.get(key);
            if (by === undefined) {
                by = cost.refuted ? -1 : pz.explanations.findIndex((e) => {
                    const f = e.formula ?? this.model.cards.get(e.inference)?.formula;
                    return !!f && !this.model.problem.consistent(facts, fixed, { extra: [...extra, { not: f }] }).ok;
                });
                this.costCache.map.set(key, by);
            }
            if (by >= 0) out.explained.push({ puzzle: pz.id, by }); else out.residue.push(pz.id);
        }
        return out;
    }

    /**
     * The held inferences a theory's answers agree with (one alone entails one of its answers) and go against (one
     * contradicts them), leaving out those it rests on and those the player doubts. Read off the solver, not off a
     * partial evaluation: an implication whose condition the answers leave open neither agrees nor goes against.
     */
    theorySupport(theory) {
        const fixed = theory.assignment ?? {};
        const restsOn = theory.rests_on ?? [];
        const agree = [];
        const against = [];
        for (const k of this.heldInferences()) {
            if (this.isSuspected(k) || restsOn.includes(k)) continue;
            const v = this.#bearing(k, fixed);
            if (v > 0) agree.push(k); else if (v < 0) against.push(k);
        }
        return { agree, against };
    }

    /** How one inference bears on a set of answers: -1 against, 1 for (entails one of them), 0 neither. Cached. */
    #bearing(k, fixed) {
        const key = `${k}#${JSON.stringify(fixed)}`;
        this.bearingCache ??= new Map();
        if (this.bearingCache.has(key)) return this.bearingCache.get(key);
        const f = this.model.cards.get(k)?.formula;
        let v = 0;
        if (f && !this.model.problem.consistent([], fixed, { extra: [f] }).ok) v = -1;
        else if (f && Object.entries(fixed).some(([s, x]) => !this.model.problem.consistent([], {}, { extra: [f, { ne: [s, x] }] }).ok)) v = 1;
        this.bearingCache.set(key, v);
        return v;
    }

    // ---------- readings ----------
    /**
     * How a card reads under each story: for each reading (a slot that carries what the card means) whose question
     * the player has met, the player's own settled answer (null if open) and each theory met that answers it.
     * Switching stories is switching readings.
     */
    readingsOf(card) {
        return (this.model.data.readings ?? []).filter((r) => r.cards.includes(card) && this.slotVisible(r.slot)).map((r) => ({
            reading: r.id,
            slot: r.slot,
            mine: this.settled(r.slot),
            layers: this.visibleTheories().filter((t) => t.assignment[r.slot] !== undefined).map((t) => ({ layer: t.id, value: t.assignment[r.slot] })),
        }));
    }
    /** The held cards a slot re-reads: what settling it, or answering it in a theory, changes the meaning of. */
    revisedBy(slot) {
        return [...new Set((this.model.data.readings ?? []).filter((r) => r.slot === slot).flatMap((r) => r.cards))].filter((c) => this.knows(c));
    }

    // ---------- dropping a hypothesis ----------
    /**
     * The scenario a drop speaks of: a theory, or a candidate (slot = value). A candidate weighed against a rival is
     * the rival's story with the candidate in its place ("the maid version": the inside story, the maid drugging).
     */
    scenarioOf(target, rival = null) {
        if (target.theory) return this.visibleTheories().find((t) => t.id === target.theory) ?? null;
        if (target.slot) return { assignment: { ...(rival?.assignment ?? {}), [target.slot]: target.value } };
        return null;
    }

    /**
     * Drop a theory or a candidate for a reason (DROP_REASONS): a stance, never refused, taken back with undrop. `rival`
     * is a theory id (out-explained, more hands), `cites` card ids (a card). Checked by dropCheck, never refused for it;
     * `held` is the paragraph a reason that holds was first given (null if none yet): what the score counts.
     */
    drop(target, reason, { rival = null, cites = [] } = {}) {
        if (!DROP_REASONS.includes(reason) || !this.scenarioOf(target)) return { ok: false, reason: 'nothing to drop' };
        if (['out-explained', 'more-hands'].includes(reason) && !this.visibleTheories().some((t) => t.id === rival)) return { ok: false, reason: 'choose a theory that does better' };
        if (reason === 'card' && !(cites.length && cites.every((c) => this.knows(c)))) return { ok: false, reason: 'cite a card you hold' };
        const key = dropKey(target);
        const was = this.drops.get(key);
        this.drops.set(key, { target, reason, rival, cites, para: was?.para ?? this.read - 1, held: was?.held ?? null });
        if (this.drops.get(key).held === null && this.dropCheck(target)?.ok) this.drops.get(key).held = this.read - 1;
        return { ok: true, key };
    }
    undrop(target) { return this.drops.delete(dropKey(target)); }
    dropOf(target) { return this.drops.get(dropKey(target)) ?? null; }

    /**
     * Does the reason hold, from what the player holds? {ok, ...}: out-explained, the rival's residue a strict part of
     * the dropped one's; more hands, more people in its acts than the rival's; cost, something it needs wrong; a card,
     * the cited card in its cost or against its answers outright. Never by truth.
     */
    dropCheck(target) {
        const d = this.dropOf(target);
        if (!d) return null;
        const rival = d.rival ? this.visibleTheories().find((t) => t.id === d.rival) ?? null : null;
        const mine = this.scenarioOf(target, rival);
        if (!mine) return { ok: false, gone: true };
        if (d.reason === 'out-explained') {
            if (!rival) return { ok: false, gone: true };
            const a = this.residue(mine).residue;
            const b = this.residue(rival).residue;
            return { ok: b.length < a.length && b.every((z) => a.includes(z)), residue: a, rivalResidue: b };
        }
        if (d.reason === 'more-hands') {
            if (!rival) return { ok: false, gone: true };
            const a = this.hands(mine);
            const b = this.hands(rival);
            return { ok: a.length > b.length, hands: a, rivalHands: b };
        }
        const cost = this.scenarioCost(mine);
        if (d.reason === 'cost') return { ok: cost.items.length > 0 || cost.refuted, cost };
        const inCost = cost.items.some((i) => i.cards.some((c) => d.cites.includes(c)));
        const owner = (id) => trustedClaim(this.model, id) ?? this.model.constraints.get(id)?.inference ?? null;
        const cited = this.workingConstraints().filter((id) => d.cites.includes(owner(id)));
        return { ok: inCost || (cited.length > 0 && !this.model.problem.consistent(cited, mine.assignment).ok), cost };
    }

    /** The people a scenario's answers make act: the agents it names that are people. */
    hands(theory) {
        const out = new Set();
        for (const [s, v] of Object.entries(theory.assignment ?? {})) {
            if (this.model.slots.get(s)?.facet === 'agent' && this.model.cards.get(v)?.kind === 'person') out.add(v);
        }
        return [...out];
    }

    /**
     * The drops the annotation counts (thoughts with `dropped` naming a theory or a candidate): each with its deadline (Holmes's paragraph, or where
     * the story itself makes the hypothesis untenable, `dropped.deadline`), the paragraph the player dropped it (null
     * if not), the paragraph they first gave a reason for it that holds (`held`: a reason that does not hold
     * scores nothing), and whether that was before the deadline (it scores). Wrong turns cost nothing; nothing counts in
     * Trivial.
     */
    dropScores() {
        // A doubt of an inference (t68.3's "two stories") is the doubt's, unscored: Holmes never says it.
        return (this.model.data.thoughts ?? []).filter((t) => t.dropped && !t.dropped.inference).map((t) => {
            const d = t.dropped;
            const mine = this.autoSolves() ? null : this.dropOf(d);
            const at = mine?.para ?? null;
            const held = mine?.held ?? null;
            const holmes = t.holmes && !t.holmes.never && t.holmes.paras?.length ? t.holmes.paras[0] : d.deadline ?? null;
            return { thought: t.id, para: t.para, deadline: holmes, dropped: at, held, scores: held !== null && holmes !== null && held < holmes };
        });
    }
    dropScore() {
        const rows = this.dropScores();
        return { dropped: rows.filter((r) => r.dropped !== null).length, scored: rows.filter((r) => r.scores).length, possible: rows.filter((r) => r.deadline !== null).length, of: rows.length };
    }

    // ---------- sealed checks ----------
    /**
     * Seal a check the player plans before Holmes makes it: a template verb with each of its fields filled by a card
     * the player holds, and optionally the result they expect (one of the template's outcomes), an answer over a
     * question they hold that the result would give, and a theory it comes from. It is recorded with the paragraph
     * and never edited; nothing says whether Holmes will make it. Incremental mode: `lifts` says how many of the rows
     * the story waits on now it made (its only check).
     */
    seal(verb, fields, opts = {}) {
        return this.#lifts(() => this.#seal(verb, fields, opts));
    }
    #seal(verb, fields, { expect = null, answer = null, theory = null } = {}) {
        const tpl = CHECK_TEMPLATES[verb];
        if (!tpl) return { ok: false, reason: `a check is one of: ${Object.keys(CHECK_TEMPLATES).join(', ')}` };
        for (const f of tpl.fields) if (!fields?.[f] || !this.knows(fields[f])) return { ok: false, reason: `choose a card you hold for ${f}` };
        if (Object.keys(fields).some((f) => !tpl.fields.includes(f))) return { ok: false, reason: `${verb} has the fields ${tpl.fields.join(', ')}` };
        if (expect !== null && !tpl.outcomes.includes(expect)) return { ok: false, reason: `expect one of: ${tpl.outcomes.join(', ')}` };
        if (theory !== null && !this.visibleTheories().some((t) => t.id === theory)) return { ok: false, reason: 'cite a theory you can see' };
        if (answer !== null && (expect === null || [...slotsIn(answer)].some((x) => !this.model.slots.has(x) || !this.knows(this.model.slots.get(x).on)))) return { ok: false, reason: 'an expected answer goes with an expected result, over a question you hold' };
        const id = `seal-${this.seals.length + 1}`;
        this.seals.push({ id, verb, fields: { ...fields }, expect, answer, theory, para: this.read - 1, withdrawn: null });
        return { ok: true, id };
    }
    /** Withdraw a sealed check: it stays on record and no longer scores. */
    unseal(id) {
        const x = this.seals.find((s) => s.id === id);
        if (!x || x.withdrawn !== null) return false;
        x.withdrawn = this.read - 1;
        return true;
    }
    /**
     * What the theory a sealed check cites says of its expected answer, tested as residue
     * is: the theory's answers held fast, with the facts left once its cost is paid (trusted clues and the
     * world's ties, not inferences). 'says-so' (they entail the answer), 'says-otherwise' (they contradict it),
     * 'says-nothing', or 'refuted' (the theory breaks with what the player holds). Null for a seal with no answer or
     * no theory still visible. Never refuses anything.
     */
    sealTheoryTest(id) {
        const x = this.seals.find((s) => s.id === id);
        if (!x?.answer || !x.theory) return null;
        const theory = this.visibleTheories().find((t) => t.id === x.theory);
        if (!theory) return null;
        const cost = this.scenarioCost(theory);
        if (cost.refuted) return { says: 'refuted', cost };
        const facts = cost.rest.filter((k) => !this.model.constraints.get(k)?.inference);
        const fixed = theory.assignment ?? {};
        const key = `seal#${JSON.stringify([fixed, x.answer])}`;
        let says = this.costCache.map.get(key);
        if (says === undefined) {
            says = !this.model.problem.consistent(facts, fixed, { extra: [{ not: x.answer }] }).ok ? 'says-so'
                : !this.model.problem.consistent(facts, fixed, { extra: [x.answer] }).ok ? 'says-otherwise' : 'says-nothing';
            this.costCache.map.set(key, says);
        }
        return { says, cost };
    }
    /**
     * Hedged: another seal of the same check, live when Holmes makes it (sealed before, not withdrawn
     * before), expects a different result, or the same result with a different answer. Expecting every result of a
     * check is no expectation: none of them scores. Withdrawing all but one before Holmes acts lifts it.
     */
    #hedged(x, ck) {
        if (x.expect === null) return false;
        return this.seals.some((y) => y !== x && y.expect !== null && y.para < ck.at && (y.withdrawn === null || y.withdrawn >= ck.at) && this.#checkOf(y) === ck
            && (y.expect !== x.expect || (x.answer && y.answer && JSON.stringify(x.answer) !== JSON.stringify(y.answer))));
    }
    /** The case's check a sealed one matches: same verb, and every field the check names accepts the seal's card. */
    #checkOf(x) {
        return (this.model.data.checks ?? []).find((ck) => ck.plans.some((p) => p.verb === x.verb
            && Object.entries(p).every(([f, ok]) => f === 'verb' || ok.includes(x.fields[f])))) ?? null;
    }
    /** Does the result's answer give the expected one? */
    #answerGiven(given, expected) {
        if (!expected) return true;
        if (!given) return false;
        const eqs = (given.and ?? [given]).filter((f) => f.eq).map((f) => f.eq);
        return evaluate(expected, new Map(eqs), this.model.timeOrder) === true;
    }
    /**
     * What the story has shown of a sealed check so far. Before Holmes's paragraph is read: nothing (not even whether
     * he will make it). Then: performed at ¶N, and the result where the story tells it (borne out or not, for an
     * expectation), "not told here" until then, and at the story's end "never told" or, for a check Holmes never
     * made, "not made".
     */
    sealStatus(id) {
        const x = this.seals.find((s) => s.id === id);
        if (!x) return null;
        const ck = this.#checkOf(x);
        const base = { id, sealed: x.para, withdrawn: x.withdrawn };
        if (!ck || this.read <= ck.at) return { ...base, performed: null, made: this.finished() && !ck ? false : null };
        const at = ck.result.shown ?? ck.result.late ?? null;
        const told = at !== null && this.read > at;
        const borne = !told || x.expect === null ? null : x.expect === ck.outcome && this.#answerGiven(ck.answer, x.answer);
        return { ...base, performed: ck.at, check: ck.id, result: told ? at : null, outcome: told ? ck.outcome : null, borne, never: !!ck.result.never && this.finished() };
    }
    /**
     * The checks the annotation counts (thoughts with `checks`): each with its deadline (the paragraph where Holmes
     * makes it), the paragraph the player sealed a matching check that expects what the thought expects (null if
     * not; a withdrawn seal does not count), whether the expected result was borne out (null while pending, never
     * told, or nothing expected), and whether it scores: sealed before the deadline and not contradicted. A thought
     * with no Holmes paragraph (the maid's question) is recorded and cannot score. Nothing counts in Trivial.
     */
    checkScores() {
        const checks = new Map((this.model.data.checks ?? []).map((c) => [c.id, c]));
        return (this.model.data.thoughts ?? []).filter((t) => t.checks?.length).flatMap((t) => t.checks.map((want) => {
            const ck = checks.get(want.check);
            const dated = !!(t.holmes && !t.holmes.never && t.holmes.paras?.length);
            const matching = this.autoSolves() ? [] : this.seals.filter((x) => x.withdrawn === null && this.#checkOf(x) === ck
                && (want.expect === undefined || (x.expect === want.expect && this.#answerGiven(x.answer, want.answer))));
            // An expectation hedged by another scores nothing; a plan with no expectation is not hedged.
            const ok = want.expect === undefined ? matching : matching.filter((x) => !this.#hedged(x, ck));
            const sealed = ok.length ? Math.min(...ok.map((x) => x.para)) : null;
            const at = ck.result.shown ?? ck.result.late ?? null;
            const borne = want.expect === undefined || at === null || this.read <= at ? null : want.expect === ck.outcome && this.#answerGiven(ck.answer, want.answer);
            return { thought: t.id, check: ck.id, para: t.para, deadline: ck.at, sealed, borne, scores: dated && sealed !== null && sealed < ck.at && borne !== false, ...(ok.length < matching.length && !ok.some((x) => x.para < ck.at) && { hedged: true }) };
        }));
    }
    /** In aggregate: the thoughts' checks sealed, and those before Holmes, out of those he makes. */
    checkScore() {
        const rows = this.checkScores();
        const dated = this.#datedThoughts();
        return { sealed: rows.filter((r) => r.sealed !== null).length, scored: rows.filter((r) => r.scores).length, possible: rows.filter((r) => dated.has(r.thought)).length, of: rows.length };
    }
    #datedThoughts() {
        return new Set((this.model.data.thoughts ?? []).filter((t) => t.holmes && !t.holmes.never && t.holmes.paras?.length).map((t) => t.id));
    }
    /**
     * The absences the annotation dates (ABSENCE thoughts with a Holmes paragraph and a clue the player files): the
     * paragraph the player filed it (null if not, or if the game filed it in Trivial), and whether that was before
     * Holmes's (it scores). The dog, filed at ¶34, scores against ¶180.
     */
    absenceScores() {
        const filed = new Map(this.filed.map((f) => [f.id, f.para]));
        return (this.model.data.thoughts ?? []).filter((t) => t.tag === 'ABSENCE' && t.holmes && !t.holmes.never && t.holmes.paras?.length && (t.maps ?? []).some((m) => this.absenceById().has(m))).map((t) => {
            const at = (t.maps ?? []).map((m) => filed.get(m)).filter((x) => x !== undefined);
            const para = this.autoSolves() || !at.length ? null : Math.min(...at);
            const holmes = t.holmes.paras[0];
            return { thought: t.id, para: t.para, holmes, filed: para, scores: para !== null && para < holmes };
        });
    }
    absenceScore() {
        const rows = this.absenceScores();
        return { filed: rows.filter((r) => r.filed !== null).length, scored: rows.filter((r) => r.scores).length, possible: rows.length };
    }

    // ---------- the record against Holmes ----------
    /**
     * The player's record against Holmes, as far as the story has been read: the rows of the six score families whose
     * deadline (Holmes's paragraph, or where the story makes a hypothesis untenable) has been read. A row whose
     * deadline is still ahead is left out: shown early, it would tell the player that the move is right. Each row:
     * {family, thought, deadline, at (where the player made the move, or null), scores, lead (paragraphs ahead of the
     * deadline), names (held cards it can be told by)} and, by family, what it needs to be told: `concludes` (a step
     * with no inference of its own), `exceptions` ({target, exception, text}), `target` (a drop), `seal` (the earliest
     * matching seal's id). `why` on a row the player made that does not count: 'reason' (a drop whose reason
     * did not hold), 'hedged' (a check expected both ways). `families`: per family the rows scored and passed, and once
     * the story has ended, possible.
     * Rows that can never score (no deadline) are left out. Nothing scores in Trivial.
     */
    record() {
        const passed = (d) => d !== null && d !== undefined && d < this.read;
        const held = (ids) => [...new Set(ids)].filter((x) => x && this.knows(x));
        const thought = new Map((this.model.data.thoughts ?? []).map((t) => [t.id, t]));
        const dated = this.#datedThoughts();
        const rows = [];
        const add = (family, r, deadline, at, names, more = {}) => {
            if (!passed(deadline)) return;
            rows.push({ family, thought: r.thought, deadline, at: at ?? null, scores: !!r.scores, lead: r.scores ? deadline - at : null, names: held(names), ...more });
        };
        for (const r of this.thoughtScores()) {
            const needs = this.stepInferences(r.thought);
            add('deduction', r, r.holmes, r.made, needs ?? [], needs ? {} : { concludes: this.routeById.get(r.thought)?.concludes ?? null });
        }
        for (const r of this.noticeScores()) add('notice', r, r.holmes, r.investigated, r.cards, { leads: r.leads });
        for (const r of this.raiseScores()) {
            const exceptions = r.raises.map((x) => ({ ...x, text: this.applicationsOf(x.target).flatMap((a) => a.exceptions).find((e) => e.id === x.exception)?.text ?? null }));
            add('raise', r, r.holmes, r.raised, r.raises.map((x) => x.target), { exceptions });
        }
        for (const r of this.dropScores()) {
            const d = thought.get(r.thought).dropped;
            add('drop', r, r.deadline, r.held ?? r.dropped, [d.theory, d.value, ...(d.cites ?? [])], { target: d.theory ? { theory: d.theory } : { slot: d.slot, value: d.value }, ...(r.dropped !== null && r.held === null && { why: 'reason' }) });
        }
        for (const r of this.checkScores()) {
            if (!dated.has(r.thought)) continue;
            const seal = (r.hedged ? this.seals.find((x) => x.withdrawn === null && x.para < r.deadline && this.#checkOf(x)?.id === r.check)
                : r.sealed === null ? null : this.seals.find((x) => x.withdrawn === null && x.para === r.sealed && this.#checkOf(x)?.id === r.check))?.id ?? null;
            add('check', r, r.deadline, r.sealed, [], { check: r.check, seal, ...(r.hedged && { why: 'hedged' }) });
        }
        for (const r of this.absenceScores()) add('absence', r, r.holmes, r.filed, (thought.get(r.thought).maps ?? []).filter((m) => this.absenceById().has(m)));
        const agg = { deduction: this.score(), notice: this.noticeScore(), raise: this.raiseScore(), drop: this.dropScore(), check: this.checkScore(), absence: this.absenceScore() };
        const families = Object.fromEntries(Object.entries(agg).map(([f, a]) => {
            const mine = rows.filter((r) => r.family === f);
            return [f, { scored: mine.filter((r) => r.scores).length, passed: mine.length, possible: this.finished() ? a.possible : null }];
        }));
        return { rows: rows.sort((a, b) => a.deadline - b.deadline), families, ahead: rows.filter((r) => r.scores).length };
    }

    // ---------- the three time axes ----------
    /** Fabula: events the player holds, with their time if settled. */
    fabula() {
        return (this.model.data.events ?? []).filter((e) => this.knows(e.id)).map((e) => {
            const slot = `${e.id}.time`;
            const has = this.model.slots.has(slot);
            return { event: e, slot: has ? slot : null, settled: has ? this.settled(slot) : null, pencil: has ? this.pencil(slot) : [] };
        });
    }

    /** Investigation: cards in the order the player collected them, with the paragraph they came from. */
    investigation() {
        return [...this.unlocked].sort((a, b) => a[1].at - b[1].at).map(([id, u]) => ({ id, ...u }));
    }

    /**
     * Disclosure: where the story tells a card, and what it holds back.
     *   a rule:   {at: where the game offers it, told: where the story states it (null: never), early: offered
     *             before the story states it, supplied: this reader lacks it (lacks: the background card that says so)}
     *   a check:  {at: where Holmes makes it, result: shown / late / never}
     *   a fact:   {at: first mention, ...its `disclosure` (late: where it should have been shown, or never; policy)}
     *   other:    {at: first mention}
     */
    disclosure(id) {
        const ck = (this.model.data.checks ?? []).find((x) => x.id === id);
        if (ck) return { at: ck.at, result: ck.result };
        const c = this.model.cards.get(id);
        if (!c) return null;
        if (c.section === 'rules') {
            const told = this.#toldAt(id);
            const at = this.ruleAt.get(id);
            const out = { at, told, early: told !== null && at < told, supplied: this.lacking.has(id) };
            if (out.supplied) out.lacks = this.lacking.get(id); // the background card this reader lacks
            return out;
        }
        const at = this.story.firstAt.get(id) ?? null;
        return c.disclosure ? { at, ...c.disclosure } : { at };
    }

    /**
     * What the story held back, as far as it has been read: facts told late (once told), the background facts the
     * game supplied because this reader lacks them (once the story states them, or at the end; if held), checks
     * whose result came late (once it has), and at the end what was never told. Nothing names a paragraph not yet read. Never scored.
     * Each: {id, kind: 'late' | 'supplied' | 'never', at, told?, due?, policy?}, in story order.
     */
    heldBack() {
        const out = [];
        const end = this.finished();
        for (const c of [...(this.model.data.claims ?? []), ...(this.model.data.constraints ?? [])]) {
            const d = c.disclosure;
            if (!d) continue;
            const at = this.story.firstAt.get(c.id) ?? null;
            if (d.late !== undefined && at !== null && at < this.read && this.knows(c.id)) out.push({ id: c.id, kind: 'late', due: d.late, told: at, at: d.late, policy: d.policy });
            if (d.never && end) out.push({ id: c.id, kind: 'never', at: Infinity, policy: d.policy });
        }
        for (const r of this.model.data.rules ?? []) {
            if (!this.knows(r.id)) continue;
            const d = this.disclosure(r.id);
            if (d.supplied && (d.told === null ? end : d.told < this.read)) out.push({ id: r.id, kind: 'supplied', at: this.unlocked.get(r.id).para, told: d.told, ...(d.lacks && { lacks: d.lacks }) });
        }
        for (const ck of this.model.data.checks ?? []) {
            if (ck.result.late !== undefined && ck.result.late < this.read) out.push({ id: ck.id, kind: 'late', due: ck.at, told: ck.result.late, at: ck.at });
            if (ck.result.never && end) out.push({ id: ck.id, kind: 'never', at: ck.at });
        }
        return out.sort((a, b) => a.at - b.at);
    }
}

/** A drop's key: a theory's id, a candidate's slot=value, or an inference's id. */
export function dropKey(target) {
    return target.theory ?? (target.slot ? `${target.slot}=${target.value}` : target.inference);
}

function literalsIn(f, out = []) {
    for (const [op, a] of Object.entries(f)) {
        if (['eq', 'ne'].includes(op)) out.push([a[0], a[1]]);
        else if (['in', 'nin'].includes(op)) for (const v of a[1]) out.push([a[0], v]);
        else if (op === 'and' || op === 'or') for (const g of a) literalsIn(g, out);
        else if (op === 'not') literalsIn(a, out);
        else if (op === 'implies') { literalsIn(a[0], out); literalsIn(a[1], out); }
    }
    return out;
}

/**
 * The questions a formula speaks of. A lookup ("the visitor's establishment is King's Pyland") speaks of its key,
 * the visitor, not of every person's establishment it might select.
 */
function slotsIn(f, out = new Set()) {
    if (!f || typeof f !== 'object') return out;
    const lookup = f.index ?? f.nindex;
    if (lookup) { out.add(lookup[0]); return out; }
    if (f.and || f.or) for (const g of f.and ?? f.or) slotsIn(g, out);
    else if (f.implies) { slotsIn(f.implies[0], out); slotsIn(f.implies[1], out); }
    else if (f.not) slotsIn(f.not, out);
    else slotsOf(f, out);
    return out;
}
