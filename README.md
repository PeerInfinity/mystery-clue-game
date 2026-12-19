# Mystery clue game

A deduction game played in the browser, and a sibling repository of [Archipelago-CC](https://github.com/PeerInfinity/Archipelago-CC), which
includes it as a git submodule. **AI disclosure:** the code and the documentation in this repository are
predominantly AI-generated, written with [Claude Code](https://claude.ai/code).

**Play in your browser:** [the start page](https://peerinfinity.github.io/mystery-clue-game/start.html) · [How to play](https://peerinfinity.github.io/mystery-clue-game/guide.html)

You read a short detective story a paragraph at a time and keep an ordered list of what happened: who was where, who
did what, and when. What the narrator sees is confirmed; everything else reached the narrator through a chain of people,
starts as uncertain, and counts for nothing until you choose how far to trust it (five levels, from confirmed to
ruled out). The page lists the contradictions among what you accept. The story raises
questions as it goes; before it gives an answer away you show it, by linking the evidence and circling the answer the
evidence leaves.

## The cases

[The start page](https://peerinfinity.github.io/mystery-clue-game/start.html) lists every case, with a line on each:

- **Short cases**: eighteen invented stories of a few paragraphs, about two minutes each, each built around one move
  of the game.
- **Time loop cases**: seven longer stories in which you are given a few hours and may live through them as often
  as you need. Each time you choose where to go; what you learn stays with you, and nothing else does.
- **A longer case**, [The Fire at the Custom House](https://peerinfinity.github.io/mystery-clue-game/?case=cases/custom-house-fire),
  the first full-size story written for this game: twenty-five questions and twenty-four papers. You hold four
  papers at the start and earn the others by answering questions, in an order drawn afresh for each game.
- **The same cases, told from their data**: experiments in which a case's text is made from its data, by a script
  or by a model.
- **Play with Archipelago**: seven of the cases can also be played inside the
  [Archipelago-CC](https://github.com/PeerInfinity/Archipelago-CC) frontend, which shows the case beside its logic.

These stories, written for this system, are the project's present direction
([`docs/authored-stories.md`](docs/authored-stories.md), which contains spoilers).

**Two full cases**, both by Arthur Conan Doyle (1892, public domain), which the page was built on. You read them as Dr
Watson. They are experiments, kept in [`v2/`](v2/README.md) as they stood on 2026-11-11, with their own copy of the
page, so the page can change for the new stories without disturbing them:

- [**Silver Blaze**](https://peerinfinity.github.io/mystery-clue-game/v2/), the case the game was built on, refined over many rounds of review.
- [**The Adventure of the Speckled Band**](https://peerinfinity.github.io/mystery-clue-game/v2/?case=cases/speckled-band), the first story set up by the new-story
  pipeline ([`v2/pipeline/README.md`](v2/pipeline/README.md)): a first version, not reviewed by hand, so it may have
  rough edges, such as a label that says more than the story has told.

## Status: experimental, a working foundation

Each story is modelled whole: every event, where each one came from and through whom, and the questions it raises.
Nothing on the page runs ahead of the paragraph you have read. It can be played to the end, with hints from wherever
you are, and a careful reader's playthrough can be watched. It is a foundation more than a finished game and may
change a great deal: the directions it might grow in are collected in [`docs/authored-stories.md`](docs/authored-stories.md)
and [`docs/ideas.md`](docs/ideas.md) (both contain spoilers).

## What is in it

- **The timeline**, as a list or as a grid by place or by source, filled in as you read.
- **Trust** per link of each chain and per statement, and a cap per person; what you trust decides what is on the
  timeline.
- **Contradictions**, found automatically among what you accept, each traced to both sides' chains, and **likely
  clashes**, two things that can both hold but sit badly together.
- **Questions** to answer by circling and crossing out, and a gate before each answer the story gives away.
- **Rooms and observations** (in a story that needs them): mark the ways into a room, build a route through it,
  and point out which entries bear on an open question; the page fills in what each shows.
- **Reasoning moves**: point out a change, what an action needs and does, what it is for, and what a plan would
  need, each checked against the timeline.
- **Papers**: in some cases the clues are papers of their own, read in any order, held from the start or earned by
  answering questions.
- **Visits on a budget of time** (the time loop cases): places to go, each costing part of the loop, some open only
  at certain hours, some a journey apart; a record of each loop, and of what you have learnt.
- **Cards** for everyone and everything met so far; every name in the story is a link, and words a
  modern reader may not know are explained.
- **Hints** on request, in three steps from where to look to making the move for you.
- **An autoplay**: a careful reader fills in the whole timeline through the page.
- **Three layouts** (three columns, or panels with tabs, two or one), a light and a dark theme.

## The earlier game

The page grew out of an earlier game on Silver Blaze,
**[kept at `v1/`](https://peerinfinity.github.io/mystery-clue-game/v1/)** with
[its own guide](https://peerinfinity.github.io/mystery-clue-game/v1/guide.html). Its people, places, things and
clues become cards; every card raises questions with candidate answers, like pencil marks in sudoku; you rule
answers out and build inferences, citing the cards that justify them, against Holmes's record. It was an experiment
in turning Holmes's reasoning into game mechanics, and it showed the limits of that approach: even a player who has
worked out the solution must then guess how to express it in the game's moves (the old adventure-game problem), and
the size of the case makes that worse. It has four difficulties, theories and checks, notes, hints and an autoplay
of its own. It may be removed later.

## Run it locally

```
node scripts/serve.js            # http://localhost:8321/ (the full cases: /v2/; the earlier game: /v1/)
npm test                         # the engine's, the scripts' and the page's tests (about fifteen seconds)
npm run validate-world           # validate every short case
npm run page-checks-all          # every case played through the real page, in Chrome (about forty minutes,
                                 # nearly all of it the longer case; one case: CASE=<dir> npm run page-checks)
```

No build step and no runtime dependencies (`npm install` fetches only the schema checker the tests use).

## Documentation

- [`docs/technical.md`](docs/technical.md): how it is built, the commands, the checks. No spoilers.
- [`docs/case-format.md`](docs/case-format.md): the case format and the engine behaviour it drives. Spoilers.
- [`docs/authored-stories.md`](docs/authored-stories.md): the present direction, what each short case showed, and the
  mechanics to add. Spoilers.
- [`docs/time-loop-premise.md`](docs/time-loop-premise.md): the rules every time loop story follows, and where the
  cases stand against them. Spoilers.
- [`guide.html`](https://peerinfinity.github.io/mystery-clue-game/guide.html): the player's guide. No spoilers.
- [`v2/docs/reading-annotated.md`](v2/docs/reading-annotated.md): a careful reader's thoughts through the whole of
  Silver Blaze, the specification the moves were built from. Spoilers.
- [`v2/docs/logic-audit.md`](v2/docs/logic-audit.md): for each answer the gate asks for in Silver Blaze, which links
  of the reader's reasoning the page supports. Spoilers.
- [`docs/ideas.md`](docs/ideas.md): where the project stands, why the earlier game fell short, ideas not built,
  known limitations. Spoilers.

## Licence

MIT ([`LICENSE`](LICENSE)). The two full cases, *Silver Blaze* and *The Adventure of the Speckled Band*, are Arthur
Conan Doyle's stories (1892, public domain); their text stays in the public domain, and the MIT licence covers only
this project's own work on them.
