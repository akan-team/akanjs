export const rows = ["a", "b"] as const;
export type Row = (typeof rows)[number];
export const people = ["ann", "ben"] as const;
export type Person = (typeof people)[number];

/** Every kind a form's field may be of. `pin` is a secret one, which no draft keeps; an empty `note` is a text, not none. */
export const planFields = [
  "title",
  "memo",
  "note",
  "count",
  "score",
  "day",
  "leftOn",
  "kind",
  "isOpen",
  "tags",
  "stay",
  "stops",
  "place",
  "photo",
  "photos",
  "pin",
] as const;
export type PlanField = (typeof planFields)[number];

/**
 * `book` lists the records with a button for each and three for a new one; `sent` shows the new form that an action
 * opened for it; the others fill one of their own, or have none.
 */
export const planPages = ["book", "new", "dayNew", "sent", "a", "b", "away"] as const;
export type PlanPage = (typeof planPages)[number];
const visitedPages = planPages.filter((page) => page !== "sent");
export const isRow = (page: string): page is Row => (rows as readonly string[]).includes(page);

/** `lost`: the server did what it was asked and nobody heard of it. */
export type PlanAnswer = "ok" | "invalid" | "unsigned" | "conflict" | "broken" | "offline" | "lost";
export const planButtons = ["plain", "seeded", "dated"] as const;
export type PlanButton = (typeof planButtons)[number];
/** `own` is what the form opened with; a number stands for a value nobody else writes. */
export type PlanValue = "empty" | "own" | number;

export type PlanAct =
  | { does: "new"; by: PlanButton }
  | { does: "edit"; row: Row; answer?: PlanAnswer; ms?: number }
  | { does: "type"; field: PlanField; to: PlanValue }
  | { does: "upload"; field: "photo" | "photos"; answer?: PlanAnswer; ms?: number }
  | { does: "save"; answer?: PlanAnswer; ms?: number; twice?: true }
  | { does: "visit"; page: PlanPage; answer?: PlanAnswer; ms?: number }
  | { does: "send"; by: PlanButton }
  | { does: "refresh"; ms?: number }
  | { does: "others"; row: Row; field: PlanField; to: number }
  | { does: "otherTab"; to: number }
  | { does: "signIn"; who: Person }
  | { does: "reload"; days?: number }
  | { does: "back" | "cancel" | "restore" | "discard" | "signOut" | "sessionEnds" };

/** So many milliseconds after the one before it. */
export type PlanMove = PlanAct & { after: number };

export interface FormPlan {
  opensOn: PlanPage;
  signedIn: boolean;
  /** Each page stays mounted under the next one, as in the stack of a phone app: the last of them live, or hidden too. */
  keepsPages?: "live" | "hidden";
  /** A page of another record is drawn in the place of the one before, which React then keeps. */
  keepsPlace?: true;
  refusesOverwrite?: true;
  /** The form that a page fills by itself is there again once it is saved. */
  resets?: true;
  moves: PlanMove[];
}

/** Mulberry32: the same seed draws the same plan. */
const diceOf = (seed: number) => {
  let at = seed;
  const roll = () => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <Item>(items: readonly Item[]) => items[Math.floor(roll() * items.length)] as Item;
  return { pick, chance: (odds: number) => roll() < odds, below: (limit: number) => Math.floor(roll() * limit) };
};
type Dice = ReturnType<typeof diceOf>;

const waits = [0, 3, 30, 110, 170, 430, 430, 900, 900] as const;
const answerMs = [0, 7, 60, 330, 1_300] as const;
//? No sum of them is the seven days after which a draft goes, on which a millisecond would decide.
const daysAway = [2, 4] as const;
const failures = ["invalid", "unsigned", "conflict", "broken", "offline", "lost"] as const;

const answeredOf = ({ pick, chance }: Dice, odds = 0.3) => ({
  ...(chance(odds) ? { answer: pick(failures) } : {}),
  ...(chance(0.7) ? { ms: pick(answerMs) } : {}),
});

/** What the plan so far has most likely led to, so that most of its moves find something to act on. */
interface Likely {
  page: PlanPage;
  under: PlanPage[];
  form: Row | "new" | null;
  typed: PlanField[];
  hasDraft: boolean;
  hasMoved: boolean;
  isSaving?: true;
  resets?: true;
}

const formOf = (page: PlanPage) => (isRow(page) ? page : page === "book" || page === "away" ? null : "new");

const typingOf = ({ pick, chance }: Dice, { typed }: Likely, serial: number): PlanAct => {
  const field =
    typed.length && chance(0.4) ? pick(typed) : chance(0.4) ? pick(["title", "day"] as const) : pick(planFields);
  const isAgain = typed.includes(field);
  return {
    does: "type",
    field,
    to: chance(isAgain ? 0.4 : 0.05) ? "empty" : chance(isAgain ? 0.25 : 0.05) ? "own" : serial,
  };
};

const reloadOf = ({ pick, chance }: Dice): PlanAct => ({
  does: "reload",
  ...(chance(0.6) ? { days: pick(daysAway) } : {}),
});

const visitOf = (dice: Dice, { page, under }: Likely): PlanAct => {
  if (under.length && dice.chance(0.5)) return { does: "back" };
  if (page !== "sent" && dice.chance(0.12)) return { does: "send", by: dice.pick(planButtons) };
  return { does: "visit", page: dice.pick(visitedPages.filter((each) => each !== page)), ...answeredOf(dice, 0.05) };
};
const sessionOf = ({ pick }: Dice): PlanAct =>
  pick([
    { does: "signOut" },
    { does: "sessionEnds" },
    ...people.map((who) => ({ does: "signIn", who }) as const),
  ] as const);

//? No answer of the server tells of a secret field.
const othersField = (field: PlanField) => (field === "pin" ? "title" : field);
const othersOf = ({ pick, chance }: Dice, { form, typed }: Likely, serial: number): PlanAct => ({
  does: "others",
  row: form === "new" || !form ? pick(rows) : form,
  field: chance(0.4) && typed.length ? othersField(pick(typed)) : pick(planFields.slice(0, -1)),
  to: serial,
});

const actInForm = (dice: Dice, likely: Likely, serial: number): PlanAct => {
  const { pick, chance } = dice;
  const { typed, hasDraft, hasMoved, page } = likely;
  const isBehind = hasMoved && typed.length > 0;
  if (hasDraft && chance(0.2)) return { does: pick(["restore", "discard"] as const) };
  if (hasDraft && chance(0.25)) return { does: "save", ms: pick(answerMs.slice(-2)) };
  if (hasDraft && chance(0.25)) return typed.length ? reloadOf(dice) : typingOf(dice, likely, serial);
  if (hasMoved && chance(isBehind ? 0.6 : 0.2)) return chance(0.5) ? { does: "refresh" } : reloadOf(dice);
  if (typed.length && isRow(page) && !hasMoved && chance(0.2)) return othersOf(dice, likely, serial);
  const does = pick([
    ...(["type", "type", "type", "type", "type", "type"] as const),
    ...(["save", "save", "visit", "upload"] as const),
    ...(typed.length ? (["type", "save", "save", "reload", "visit", "others", "others", "otherTab"] as const) : []),
    ...(page === "book" ? (["cancel", "cancel"] as const) : (["refresh"] as const)),
    ...(hasMoved ? (["refresh", "refresh", "reload", "visit"] as const) : []),
    ...(hasDraft ? (["restore", "restore", "discard", "discard"] as const) : []),
    ...(chance(0.3) ? (["session"] as const) : []),
  ]);
  if (does === "type") return typingOf(dice, likely, serial);
  if (does === "upload") return { does, field: pick(["photo", "photos"] as const), ...answeredOf(dice, 0.2) };
  if (does === "save") return { does, ...answeredOf(dice), ...(chance(0.2) ? { twice: true as const } : {}) };
  if (does === "visit") return visitOf(dice, likely);
  if (does === "refresh") return { does, ...(chance(0.5) ? { ms: pick(answerMs) } : {}) };
  if (does === "reload") return reloadOf(dice);
  if (does === "otherTab") return { does, to: serial };
  if (does === "others") return othersOf(dice, likely, serial);
  return does === "session" ? sessionOf(dice) : { does };
};

const actOutside = (dice: Dice, likely: Likely): PlanAct => {
  const { pick, chance } = dice;
  if (likely.isSaving && chance(0.5))
    return { does: "visit", page: pick((["new", "a", "b"] as const).filter((page) => page !== likely.page)) };
  if (chance(0.06)) return sessionOf(dice);
  if (chance(0.08)) return reloadOf(dice);
  if (likely.page !== "book" || chance(0.15)) return visitOf(dice, likely);
  return chance(0.5)
    ? { does: "new", by: pick(planButtons) }
    : { does: "edit", row: pick(rows), ...answeredOf(dice, 0.1) };
};

/** What the act most likely leaves. */
const afterAct = ({ isSaving: _, ...likely }: Likely, act: PlanAct): Likely => {
  const left = { ...likely, form: null, typed: [], hasDraft: likely.hasDraft || likely.typed.length > 0 };
  if (act.does === "type") return { ...likely, typed: [...likely.typed, act.field] };
  if (act.does === "upload") return { ...likely, typed: [...likely.typed, act.field] };
  if (act.does === "new") return { ...likely, form: "new" };
  if (act.does === "edit") return { ...likely, form: act.row };
  if (act.does === "save" && !act.answer)
    return {
      ...likely,
      form: likely.resets && likely.page !== "sent" ? formOf(likely.page) : null,
      typed: [],
      hasDraft: false,
      ...((act.ms ?? 0) >= 330 ? { isSaving: true as const } : {}),
    };
  if (act.does === "cancel") return left;
  const { page, under } = likely;
  if (act.does === "visit") return { ...left, page: act.page, under: [...under, page], form: formOf(act.page) };
  if (act.does === "send") return { ...left, page: "sent", under: [...under, page], form: "new" };
  if (act.does === "back") {
    const before = under.at(-1);
    return before ? { ...left, page: before, under: under.slice(0, -1), form: formOf(before) } : likely;
  }
  if (act.does === "reload")
    return { ...left, under: [], form: page === "sent" ? null : formOf(page), hasMoved: false };
  if (act.does === "refresh")
    return {
      ...likely,
      form: likely.form ?? formOf(likely.page),
      hasDraft: likely.hasDraft || likely.hasMoved,
      hasMoved: false,
    };
  if (act.does === "others") return { ...likely, hasMoved: true };
  if (act.does === "restore" || act.does === "discard") return { ...likely, hasDraft: false };
  if (act.does === "signIn" || act.does === "signOut" || act.does === "sessionEnds")
    return { ...left, page: "away", under: [...under, page] };
  return likely;
};

/** Somebody goes on in a form whose save is on its way, and comes back to its record once that is answered. */
const goingOn = (dice: Dice, likely: Likely, serial: number): PlanMove[] => {
  const { pick, chance, below } = dice;
  const acts = Array.from({ length: 1 + below(2) }, (_, at): PlanAct => {
    if (chance(0.1)) return { does: pick(["cancel", "restore", "discard"] as const) };
    return chance(0.05) ? { does: "otherTab", to: serial + at } : typingOf(dice, likely, serial + at);
  });
  const moves = acts.map((act) => ({ after: pick(waits.slice(0, 5)), ...act }));
  const { form, page } = likely;
  if (!form || form === "new" || chance(0.5)) return moves;
  const again: PlanAct = page === "book" ? { does: "edit", row: form } : { does: "reload" };
  return [...moves, { after: 1_400, ...again }, ...(chance(0.5) ? [{ after: 900, does: "save" } as const] : [])];
};

export const formPlanOf = (seed: number): FormPlan => {
  const dice = diceOf(seed);
  const { pick, chance, below } = dice;
  const opensOn = pick(["book", "book", "book", "new", "dayNew", "a", "b"] as const);
  //? Dice of their own, so that every other plan stays the one of its seed.
  const resets = diceOf(~seed).chance(0.3) ? { resets: true as const } : {};
  const goesOn = diceOf(seed ^ 0x2f6e2b1);
  const plan = {
    opensOn,
    signedIn: chance(0.7),
    ...(chance(0.4) ? { keepsPages: pick(["live", "hidden"] as const) } : {}),
    ...(chance(0.25) ? { keepsPlace: true as const } : {}),
    ...(chance(0.25) ? { refusesOverwrite: true as const } : {}),
    ...resets,
  };
  const moves: PlanMove[] = [];
  let likely: Likely = {
    page: opensOn,
    under: [],
    form: formOf(opensOn),
    typed: [],
    hasDraft: false,
    hasMoved: false,
    ...resets,
  };
  for (let left = 3 + below(9); left > 0; left--) {
    const isAstray = chance(0.06);
    const act =
      (likely.form === null) === !isAstray ? actOutside(dice, likely) : actInForm(dice, likely, moves.length + 1);
    moves.push({ after: pick(likely.isSaving ? waits.slice(0, 5) : waits), ...act });
    const before = likely;
    likely = afterAct(likely, act);
    if (likely.isSaving && goesOn.chance(0.5)) moves.push(...goingOn(goesOn, before, moves.length + 1));
  }
  return { ...plan, moves };
};

const omit = <Item extends object>(item: Item, key: string) =>
  Object.fromEntries(Object.entries(item).filter(([each]) => each !== key)) as Item;

/** Every plan one step simpler than `plan`, the ones that leave most out first. */
const simplerOf = (plan: FormPlan): FormPlan[] => {
  const { moves } = plan;
  const withMove = (at: number, move: PlanMove) => ({ ...plan, moves: moves.with(at, move) });
  return [
    ...moves.map((_, at) => ({ ...plan, moves: moves.toSpliced(at, 1) })),
    ...(["keepsPages", "keepsPlace", "refusesOverwrite", "resets"] as const)
      .filter((key) => plan[key])
      .map((key) => omit(plan, key)),
    ...moves.flatMap((move, at) =>
      ["answer", "ms", "twice", "days"].filter((key) => key in move).map((key) => withMove(at, omit(move, key))),
    ),
    ...(plan.signedIn ? [{ ...plan, signedIn: false }] : []),
    ...moves.flatMap((move, at) => (move.after === 900 ? [] : [withMove(at, { ...move, after: 900 })])),
    ...moves.flatMap((move, at) =>
      move.does === "type" && move.field !== "title" ? [withMove(at, { ...move, field: "title" })] : [],
    ),
    ...moves.flatMap((move, at) =>
      (move.does === "new" || move.does === "send") && move.by !== "plain"
        ? [withMove(at, { ...move, by: "plain" })]
        : [],
    ),
  ];
};

/** The smallest plan that still fails, one step simpler at a time. */
export const shrunkPlan = async (plan: FormPlan, fails: (plan: FormPlan) => Promise<boolean>): Promise<FormPlan> => {
  for (const simpler of simplerOf(plan)) if (await fails(simpler)) return await shrunkPlan(simpler, fails);
  return plan;
};
