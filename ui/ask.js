// The page's own question box, and what it asks about a saved timeline. A box of the page's own because the web client
// that frames the page does not let it open a browser dialog (`confirm` answers no there, unseen). The words of every
// question are here and nowhere else. No import, so that a test can read it.

/** The questions: `{text, yes, no}`; `must`: only its buttons answer it (Esc does not). */
export const QUESTIONS = {
    // In an Archipelago, before anything of the case is shown.
    playedBefore: { text: 'You have played this mystery before in this browser. Clear what was saved?', yes: 'Clear it', no: 'Keep it', must: true },
    // Settings → Start over…, in an Archipelago; `loops`: the case is played in loops there.
    startOverThere: ({ loops }) => ({
        text: `Start over from the first paragraph? What was saved for this mystery is cleared: your place in the story, solved questions, trust, marks and reasoning${loops ? ', and the earlier loops. A new loop starts.' : '.'} Checks already made and papers already received stay. The page's settings are kept. This cannot be undone.`,
        yes: 'Start over', no: 'Cancel',
    }),
    // The same, playing alone.
    startOver: { text: 'Start over from the first paragraph? Your trust, marks and reasoning on this device are cleared (layout, theme and the hint wait are kept). This cannot be undone.', yes: 'Start over', no: 'Cancel' },
    resetTrust: { text: 'Take back every level of trust you have set (what others say goes back to uncertain, each narrator to the story\'s default)?', yes: 'Reset trust', no: 'Cancel' },
};

/** Ask it: a promise of true (its `yes`) or false. The button that changes nothing has the focus. */
export function ask({ text, yes, no, must = false }, doc = document) {
    return new Promise((resolve) => {
        const box = doc.createElement('dialog'), p = doc.createElement('p'), row = doc.createElement('div');
        box.className = 'ask';
        p.textContent = text;
        row.className = 'row';
        const button = (label, answer) => {
            const b = doc.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.dataset.answer = answer;
            if (answer === 'no') b.className = 'quiet';
            b.addEventListener('click', () => end(answer === 'yes'));
            row.append(b);
            return b;
        };
        let ended = false;
        const end = (answer) => { if (ended) return; ended = true; box.remove(); resolve(answer); };
        button(yes, 'yes');
        const keep = button(no, 'no');
        // Esc: no, or nothing at all for a question that must be answered. A browser may close the box at a second Esc
        // whatever `cancel` says: it is opened again.
        box.addEventListener('cancel', (e) => { e.preventDefault(); if (!must) end(false); });
        box.addEventListener('close', () => { if (ended) return; if (must) box.showModal(); else end(false); });
        box.append(p, row);
        doc.body.append(box);
        box.showModal();
        keep.focus();
    });
}

/** What of a save is the page's and not the reading's: kept when the timeline is cleared. */
export const KEPT = ['layout', 'panels', 'theme', 'hintWait', 'gate', 'linkRule', 'leftList', 'answerRule', 'hideOut', 'greyClash', 'autoAgree'];
export const keptOf = (save) => Object.fromEntries(KEPT.filter((k) => save?.[k] != null).map((k) => [k, save[k]]));

/** Was anything done in this save? The page saves as soon as it is opened, and that alone is nothing done. */
export function played(save) {
    if (!save || typeof save !== 'object') return false;
    const some = (x) => (Array.isArray(x) ? x.length > 0 : !!x && typeof x === 'object' && Object.keys(x).length > 0);
    return (save.log?.length ?? 0) > 1 || Number(save.para) > 1
        || some(save.solved) || some(save.tried) || some(save.links) || some(save.marks) || some(save.reasoning) || some(save.held)
        || some(save.trust?.links) || some(save.trust?.people)
        || some(save.room?.ways) || some(save.room?.got) || some(save.room?.route)
        || (Array.isArray(save.visits?.record) && save.visits.record.some((l) => some(l?.actions)));
}
