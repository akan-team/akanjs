/** How a page of a random app lets its visitor in, draws, and leaves by itself. Addresses are `/a` or `/a?q=1`. */
export interface WalkPage {
  name: string;
  transition: "none" | "stack" | "fade" | "bottomUp";
  cache?: true;
  /** Under the one layout that keeps, beside every other such page. */
  isKept?: true;
  /** The page a deep link lays under it. */
  stackOn?: string;
  /** How long its guard waits before it lets the visitor in. */
  guardMs?: number;
  /** How long a layout over it reads. */
  layoutMs?: number;
  /** How long its render reads. */
  drawMs?: number;
  previousPageStays?: 0 | "untilDrawn";
  sends?: WalkSend;
  /** Takes the query off its own address, shallow, so long after it came to the front. */
  cleansMs?: number;
  /** Goes back by itself so long after it came to the front, as a payment page does once it is paid. */
  goesBackMs?: number;
}

/** Where a page sends every visitor on to, and how: a replace of a guard's, a render's or an effect's own. */
export interface WalkSend {
  by: "guard" | "layoutGuard" | "render" | "effect";
  how: "replace" | "redirect";
  to: string;
  ms: number;
}

export type WalkAct =
  | { does: "push" | "replace" | "link" | "launch"; to: string }
  /** Writes a query on the address of the page on screen, which stays drawn: by itself, but for a tab in it. */
  | { does: "shallow"; query: string }
  /** Calls the other of the app's two servers from then on, and opens a page there in place of the one on screen. */
  | { does: "switch"; to?: string }
  | { does: "back" | "browserBack" | "browserForward" | "refresh" | "hide" | "show" };

type WalkNext = { does: "push" | "replace"; to: string } | { does: "shallow"; query: string };

export type WalkAsk = WalkAct & {
  /** A press on a button of the app's own, or no press: a timer of the page on screen. Any other is on a `Link`. */
  by?: "button" | "timer";
  /** What the same press asks for next: its handler, or an effect of the page on screen. */
  and?: WalkNext & { by: "handler" | "effect" };
};

/** An act so many milliseconds after the one before it, or once everything has come to rest. */
export type WalkMove = WalkAsk & { after: number | "rest" };

export const isPagesOwn = ({ does, by }: Pick<WalkAct, "does"> & Pick<WalkAsk, "by">) =>
  by === "timer" || (does === "shallow" && by !== "button");

export interface Walk {
  opensOn: string;
  pages: WalkPage[];
  moves: WalkMove[];
  /** How long a navigation guard of the app thinks about each move before it lets it be made. */
  asksMs?: number;
}

export const indexPath = "/a";

export const pathOf = (address: string) => address.split("?")[0];

/** Mulberry32: the same seed draws the same walk. */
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

const names = ["a", "b", "c", "d", "e"] as const;
//? A page's guard, layout and render together wait for less than the walk takes for a rest.
const waits = [0, 0, 5, 40, 90, 150] as const;
//? Runs that end in one turn of the clock are not told apart, and a redirect of one may be taken for the other's.
const sendWaits = [0, 0, 7, 43, 153, 307] as const;
const backOdds = Number(process.env.CSR_MODEL_BACKS ?? 0.2);

const sendOf = ({ pick }: Dice, later: readonly string[]): WalkSend => {
  const by = pick(["guard", "guard", "layoutGuard", "render", "effect", "effect"] as const);
  const ms = pick(sendWaits);
  //? A `replace` is made whoever asked for it, so after a wait it moves a visitor who has given the page up.
  const how = by === "effect" || (!ms && pick([true, false])) ? "replace" : "redirect";
  return { by, how, to: `/${pick(later)}`, ms };
};

//? A page sends only to one after it, so every way ends on a page that stays; circles are `csrPromise.test.tsx`'s.
const pageOf = (dice: Dice, name: string, later: readonly string[]): WalkPage => {
  const { pick, chance } = dice;
  const isTab = chance(0.35);
  const earlier = names.slice(0, names.indexOf(name as (typeof names)[number]));
  const sends = later.length && chance(0.3) ? sendOf(dice, later) : undefined;
  const isSentAtOnce = sends?.by === "render" && sends.how === "replace";
  return {
    name,
    transition: isTab ? "none" : pick(["none", "stack", "stack", "stack", "fade", "bottomUp"] as const),
    //? Whether a kept page whose render calls `replace` does so each time it is shown is an open question.
    ...(isTab && chance(0.8) && !isSentAtOnce ? { cache: true as const } : {}),
    ...(chance(0.25) ? { isKept: true as const } : {}),
    ...(earlier.length && chance(0.4) ? { stackOn: `/${pick(earlier)}` } : {}),
    ...(!isSentAtOnce && chance(0.25) ? { guardMs: pick(waits) } : {}),
    ...(chance(0.15) ? { layoutMs: pick(waits) } : {}),
    ...(chance(0.4) ? { drawMs: pick(waits) } : {}),
    ...(chance(0.1) ? { previousPageStays: pick([0, "untilDrawn"] as const) } : {}),
    ...(sends ? { sends } : chance(0.15) ? { cleansMs: pick([0, 0, 40, 150]) } : {}),
  };
};

const actOf = ({ pick, chance }: Dice): WalkAct => {
  const to = () => `/${pick(names)}${chance(0.15) ? "?q=1" : ""}`;
  const does = pick([
    ...(["push", "push", "push", "push", "replace", "replace", "replace", "link", "link"] as const),
    ...(["back", "back", "back", "browserBack", "browserForward", "shallow", "refresh", "hide", "show"] as const),
    "switch" as const,
  ]);
  if (does === "push" || does === "replace" || does === "link") return { does, to: to() };
  if (does === "switch") return chance(0.7) ? { does, to: to() } : { does };
  if (does === "shallow") return { does, query: pick(["", "q=1", "q=2"]) };
  return { does };
};

const askerOf = ({ chance }: Dice, { does }: WalkAct): Pick<WalkAsk, "by"> => {
  const isMove = does === "push" || does === "replace";
  if (isMove && chance(0.2)) return { by: "timer" };
  return (isMove || does === "back" || does === "shallow") && chance(0.4) ? { by: "button" } : {};
};

const nextOf = ({ pick }: Dice): NonNullable<WalkAsk["and"]> => {
  const does = pick(["push", "replace", "shallow", "shallow"] as const);
  const act: WalkNext =
    does === "shallow" ? { does, query: pick(["", "q=1", "q=2"]) } : { does, to: `/${pick(names)}` };
  return { ...act, by: pick(["handler", "effect"] as const) };
};

const moveOf = (dice: Dice, after: WalkMove["after"]): WalkMove => {
  const act = actOf(dice);
  const asker = askerOf(dice, act);
  const isPress = !isPagesOwn({ ...act, ...asker }) && /push|replace|shallow/.test(act.does);
  return { after, ...act, ...asker, ...(isPress && dice.chance(0.2) ? { and: nextOf(dice) } : {}) };
};

/** A page of the walk that goes back by itself, often under one a link opens, where a back brings it to the front. */
const withBackOf = ({ pick, chance }: Dice, walk: Walk): Walk => {
  const at = pick(walk.pages.flatMap(({ sends }, idx) => (sends ? [] : [idx])));
  const over = chance(0.6) && at < names.length - 1 ? pick(names.slice(at + 1)) : null;
  const goesBackMs = pick(sendWaits);
  const pages = walk.pages.map((page, idx): WalkPage => {
    if (idx === at) return { ...omit(page, "cleansMs"), goesBackMs };
    return page.name === over ? { ...page, stackOn: `/${names[at]}` } : page;
  });
  return { ...walk, pages };
};

export const walkOf = (seed: number): Walk => {
  const dice = diceOf(seed);
  const walk = plainWalkOf(dice);
  //? Drawn last, so the plans of a seed that has no such page stay what they were before there was one.
  return dice.chance(backOdds) ? withBackOf(dice, walk) : walk;
};

const plainWalkOf = (dice: Dice): Walk => {
  const { pick, chance, below } = dice;
  const pages = names.map((name, idx) => pageOf(dice, name, names.slice(idx + 1)));
  const moves = Array.from({ length: 1 + below(7) }, (): WalkMove => {
    const after = chance(0.35) ? "rest" : pick([0, 1, 10, 16, 30, 60, 100, 200, 340, 380, 450, 700]);
    return moveOf(dice, after);
  });
  const launch: WalkMove[] = chance(0.1) ? [{ after: pick([0, 20, 100]), does: "launch", to: `/${pick(names)}` }] : [];
  const walk = { opensOn: `/${pick(names)}`, pages, moves: [...launch, ...moves] };
  if (!chance(0.12)) return walk;
  //? A `replace` a render asks for draws nothing, and nothing asks again where a press takes its place meanwhile.
  const unasked = pages.map((page): WalkPage =>
    page.sends?.by === "render" ? { ...page, sends: { ...page.sends, how: "redirect" } } : page,
  );
  return { ...walk, pages: unasked, asksMs: pick(waits) };
};

const omit = <Item extends object, Key extends keyof Item>(item: Item, key: Key) =>
  Object.fromEntries(Object.entries(item).filter(([each]) => each !== key)) as Item;

/** Every walk one step simpler than `walk`, the ones that leave most out first. */
const simplerOf = (walk: Walk): Walk[] => {
  const { pages, moves } = walk;
  const named = new Set(
    [
      //? A launch lays the index page under a page that names none.
      indexPath,
      walk.opensOn,
      ...moves
        .flatMap((move) => [move, ...(move.and ? [move.and] : [])])
        .map((move) => ("to" in move ? (move.to ?? "") : "")),
      ...pages.flatMap(({ sends, stackOn }) => [sends?.to ?? "", stackOn ?? ""]),
    ].map((address) => pathOf(address).slice(1)),
  );
  const withPage = (at: number, page: WalkPage) => ({
    ...walk,
    pages: pages.map((each, idx) => (idx === at ? page : each)),
  });
  const withMove = (at: number, move: WalkMove) => ({
    ...walk,
    moves: moves.map((each, idx) => (idx === at ? move : each)),
  });
  return [
    ...(walk.asksMs === undefined ? [] : [omit(walk, "asksMs")]),
    ...moves.map((_, at) => ({ ...walk, moves: moves.toSpliced(at, 1) })),
    ...pages.flatMap(({ name }, at) => (named.has(name) ? [] : [{ ...walk, pages: pages.toSpliced(at, 1) }])),
    ...pages.flatMap((page, at) =>
      (
        [
          "sends",
          "stackOn",
          "cleansMs",
          "goesBackMs",
          "isKept",
          "cache",
          "layoutMs",
          "guardMs",
          "drawMs",
          "previousPageStays",
        ] as const
      )
        .filter((key) => page[key] !== undefined)
        .map((key) => withPage(at, omit(page, key))),
    ),
    ...moves.flatMap((move, at) => (move.and ? [withMove(at, omit(move, "and"))] : [])),
    ...moves.flatMap((move, at) => (move.by && move.does !== "shallow" ? [withMove(at, omit(move, "by"))] : [])),
    ...moves.flatMap((move, at) => (move.after === "rest" ? [] : [withMove(at, { ...move, after: "rest" })])),
    ...moves.flatMap((move, at) =>
      "to" in move && move.to?.includes("?") ? [withMove(at, { ...move, to: pathOf(move.to) } as WalkMove)] : [],
    ),
    ...pages.flatMap((page, at) => [
      ...(page.transition === "fade" || page.transition === "bottomUp"
        ? [withPage(at, { ...page, transition: "stack" })]
        : []),
      ...(page.sends?.ms ? [withPage(at, { ...page, sends: { ...page.sends, ms: 0 } })] : []),
      ...(page.goesBackMs ? [withPage(at, { ...page, goesBackMs: 0 })] : []),
    ]),
  ];
};

/** The smallest walk that still fails, one step simpler at a time. */
export const shrunkFrom = async (walk: Walk, fails: (walk: Walk) => Promise<boolean>): Promise<Walk> => {
  for (const simpler of simplerOf(walk)) if (await fails(simpler)) return await shrunkFrom(simpler, fails);
  return walk;
};
