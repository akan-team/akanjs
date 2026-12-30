export const rows = ["a", "b"] as const;
export type Row = (typeof rows)[number];
export const people = ["ann", "ben"] as const;
export type Person = (typeof people)[number];

/** Every kind a form's field may be of. `pin` is a secret one, which no draft keeps. */
export const planFields = [
  "title",
  "memo",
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

/** `book` lists the records with a button for each and three for a new one; the others hold one form, or none. */
export const planPages = ["book", "new", "dayNew", "a", "b", "away"] as const;
export type PlanPage = (typeof planPages)[number];
export const isRow = (page: string): page is Row => (rows as readonly string[]).includes(page);

/** `lost`: the server did what it was asked and nobody heard of it. */
export type PlanAnswer = "ok" | "invalid" | "unsigned" | "conflict" | "broken" | "offline" | "lost";
export type PlanButton = "plain" | "seeded" | "dated";
/** `own` is what the form opened with; a number stands for a value nobody else writes. */
export type PlanValue = "empty" | "own" | number;

export type PlanAct =
  | { does: "new"; by: PlanButton }
  | { does: "edit"; row: Row; answer?: PlanAnswer; ms?: number }
  | { does: "type"; field: PlanField; to: PlanValue }
  | { does: "upload"; field: "photo" | "photos"; answer?: PlanAnswer; ms?: number }
  | { does: "save"; answer?: PlanAnswer; ms?: number; twice?: true }
  | { does: "visit"; page: PlanPage; answer?: PlanAnswer; ms?: number }
  | { does: "refresh"; ms?: number }
  | { does: "others"; row: Row; field: PlanField; to: number }
  | { does: "otherTab"; to: number }
  | { does: "signIn"; who: Person }
  | { does: "cancel" | "restore" | "discard" | "signOut" | "sessionEnds" | "reload" };

/** So many milliseconds after the one before it. */
export type PlanMove = PlanAct & { after: number };

export interface FormPlan {
  opensOn: PlanPage;
  signedIn: boolean;
  /** Each page stays mounted under the next one, as in the stack of a phone app. */
  keepsPages?: true;
  /** A page of another record is drawn in the place of the one before, which React then keeps. */
  keepsPlace?: true;
  refusesOverwrite?: true;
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
const failures = ["invalid", "unsigned", "conflict", "broken", "offline", "lost"] as const;

const answeredOf = ({ pick, chance }: Dice, odds = 0.3) => ({
  ...(chance(odds) ? { answer: pick(failures) } : {}),
  ...(chance(0.7) ? { ms: pick(answerMs) } : {}),
});

/** What the plan so far has most likely led to, so that most of its moves find something to act on. */
interface Likely {
  page: PlanPage;
  form: Row | "new" | null;
  typed: PlanField[];
  hasDraft: boolean;
  hasMoved: boolean;
}

const formOf = (page: PlanPage) => (isRow(page) ? page : page === "new" || page === "dayNew" ? "new" : null);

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

const visitOf = (dice: Dice, { page }: Likely): PlanAct => ({
  does: "visit",
  page: dice.pick(planPages.filter((each) => each !== page)),
  ...answeredOf(dice, 0.05),
});
const sessionOf = ({ pick }: Dice): PlanAct =>
  pick([
    { does: "signOut" },
    { does: "sessionEnds" },
    ...people.map((who) => ({ does: "signIn", who }) as const),
  ] as const);

const actInForm = (dice: Dice, likely: Likely, serial: number): PlanAct => {
  const { pick, chance } = dice;
  const { form, typed, hasDraft, hasMoved, page } = likely;
  const row = form === "new" || !form ? pick(rows) : form;
  if (hasDraft && chance(0.3)) return { does: pick(["restore", "discard"] as const) };
  if (hasMoved && chance(0.3)) return { does: pick(["refresh", "reload"] as const) };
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
  if (does === "otherTab") return { does, to: serial };
  if (does === "others")
    return {
      does,
      row,
      field: chance(0.4) && typed.length ? othersField(pick(typed)) : pick(planFields.slice(0, -1)),
      to: serial,
    };
  return does === "session" ? sessionOf(dice) : { does };
};
//? No answer of the server tells of a secret field.
const othersField = (field: PlanField) => (field === "pin" ? "title" : field);

const actOutside = (dice: Dice, likely: Likely): PlanAct => {
  const { pick, chance } = dice;
  if (chance(0.06)) return sessionOf(dice);
  if (chance(0.08)) return { does: "reload" };
  if (likely.page !== "book" || chance(0.15)) return visitOf(dice, likely);
  return chance(0.5)
    ? { does: "new", by: pick(["plain", "seeded", "dated"] as const) }
    : { does: "edit", row: pick(rows), ...answeredOf(dice, 0.1) };
};

/** What the act most likely leaves. */
const afterAct = (likely: Likely, act: PlanAct): Likely => {
  const left = { ...likely, form: null, typed: [], hasDraft: likely.hasDraft || likely.typed.length > 0 };
  if (act.does === "type") return { ...likely, typed: [...likely.typed, act.field] };
  if (act.does === "upload") return { ...likely, typed: [...likely.typed, act.field] };
  if (act.does === "new") return { ...likely, form: "new" };
  if (act.does === "edit") return { ...likely, form: act.row };
  if (act.does === "save" && !act.answer) return { ...likely, form: null, typed: [], hasDraft: false };
  if (act.does === "cancel") return left;
  if (act.does === "visit") return { ...left, page: act.page, form: formOf(act.page) };
  if (act.does === "reload") return { ...left, form: formOf(likely.page) };
  if (act.does === "refresh")
    return {
      ...likely,
      form: likely.form ?? formOf(likely.page),
      hasDraft: likely.hasDraft || likely.hasMoved,
      hasMoved: false,
    };
  if (act.does === "others") return { ...likely, hasMoved: true };
  if (act.does === "restore" || act.does === "discard") return { ...likely, hasDraft: false };
  if (act.does === "signIn" || act.does === "signOut" || act.does === "sessionEnds") return { ...left, page: "away" };
  return likely;
};

export const formPlanOf = (seed: number): FormPlan => {
  const dice = diceOf(seed);
  const { pick, chance, below } = dice;
  const opensOn = pick(["book", "book", "book", ...planPages.slice(1, -1)] as const);
  const plan = {
    opensOn,
    signedIn: chance(0.7),
    ...(chance(0.25) ? { keepsPages: true as const } : {}),
    ...(chance(0.25) ? { keepsPlace: true as const } : {}),
    ...(chance(0.25) ? { refusesOverwrite: true as const } : {}),
  };
  const moves: PlanMove[] = [];
  let likely: Likely = { page: opensOn, form: formOf(opensOn), typed: [], hasDraft: false, hasMoved: false };
  for (let left = 3 + below(9); left > 0; left--) {
    const isAstray = chance(0.06);
    const act =
      (likely.form === null) === !isAstray ? actOutside(dice, likely) : actInForm(dice, likely, moves.length + 1);
    moves.push({ after: pick(waits), ...act });
    likely = afterAct(likely, act);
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
    ...(["keepsPages", "keepsPlace", "refusesOverwrite"] as const)
      .filter((key) => plan[key])
      .map((key) => omit(plan, key)),
    ...moves.flatMap((move, at) =>
      ["answer", "ms", "twice"].filter((key) => key in move).map((key) => withMove(at, omit(move, key))),
    ),
    ...(plan.signedIn ? [{ ...plan, signedIn: false }] : []),
    ...moves.flatMap((move, at) => (move.after === 900 ? [] : [withMove(at, { ...move, after: 900 })])),
    ...moves.flatMap((move, at) =>
      move.does === "type" && move.field !== "title" ? [withMove(at, { ...move, field: "title" })] : [],
    ),
    ...moves.flatMap((move, at) =>
      move.does === "new" && move.by !== "plain" ? [withMove(at, { ...move, by: "plain" })] : [],
    ),
  ];
};

/** The smallest plan that still fails, one step simpler at a time. */
export const shrunkPlan = async (plan: FormPlan, fails: (plan: FormPlan) => Promise<boolean>): Promise<FormPlan> => {
  for (const simpler of simplerOf(plan)) if (await fails(simpler)) return await shrunkPlan(simpler, fails);
  return plan;
};
