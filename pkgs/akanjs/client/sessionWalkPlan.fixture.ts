export type WalkPerson = "ann" | "bob";

/**
 * Where the browser keeps a session: `cookie`, set by the server and out of a script's reach; `both`, the same beside a
 * token in the answer; `page`, a cookie the page writes itself; `csr`, storage alone.
 */
export type SessionKind = "cookie" | "both" | "page" | "csr";

export type WalkAct =
  | { does: "signIn"; as: WalkPerson }
  | { does: "signOut"; by: "setAuth" | "resetAuth" }
  /**
   * The visitor goes to an address of the server that signs them in, or out, and sends them on to a page; with
   * `isCookieAlone` the server takes its cookies back and ends no session.
   */
  | { does: "goSignIn"; as: WalkPerson }
  | { does: "goSignOut"; isCookieAlone?: boolean }
  /** The page signs somebody in, or out, and leaves for another one at once; `kept`, Back shows it as it was. */
  | { does: "signInAndLeave"; as: WalkPerson; isKept?: boolean }
  | { does: "signOutAndLeave" }
  /** An address of the server signs an admin in beside the user, or out, and sends the visitor on. */
  | { does: "goAdmin" }
  /** Back, to a page that the browser kept no longer as it was: its document comes `from` the cache or the server. */
  | { does: "back"; from: "cache" | "server" }
  /** The page asks for a new token now; `lost` has its answer lost, `failed` has the server answer a 503. */
  | { does: "renew"; ends?: "lost" | "failed" }
  /** The page reads a list and saves something. */
  | { does: "read" | "save" }
  /** The visitor goes to another page of the app, which the server renders. */
  | { does: "go" }
  /** The server ends every session of the person. */
  | { does: "revoke"; as: WalkPerson }
  | { does: "dropSocket" | "offline" | "online" }
  /** The tab is out of sight and stands still, and is shown again. */
  | { does: "sleep" | "wake" }
  /** The visitor leaves the page for another site, and comes back to it as it was. */
  | { does: "leave" | "comeBack" }
  | { does: "open" | "close" | "reload" };

export type WalkMove = WalkAct & {
  /** So many milliseconds after the move before it, or once nothing is under way any more. */
  after: number | "rest";
  tab: number;
};

export interface SessionWalk {
  kind: SessionKind;
  /** Who asks for a new token before the old one ends: the page, or the server as it renders one. */
  renews: "page" | "server" | "both";
  lifeMs: number;
  tabs: number;
  opensAs: WalkPerson | null;
  /** An admin is signed in beside the user, and the server renews the two sessions in turn. */
  hasAdmin?: boolean;
  /** What each way over the network takes, one after the other and then from the start again. */
  lags: number[];
  moves: WalkMove[];
}

/** Mulberry32: the same seed draws the same walk. */
export const diceOf = (seed: number) => {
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

const people = ["ann", "bob"] as const;
const minute = 60_000;

const actOf = ({ pick, chance }: Dice, { byRedirect, byDocument, stays }: WalkOption): WalkAct => {
  const does = pick([
    ...(byRedirect && !stays ? (["goSignIn", "goSignIn", "goSignIn", "goSignOut", "goSignOut"] as const) : []),
    ...(byDocument && !stays ? (["signInAndLeave", "signInAndLeave", "signOutAndLeave"] as const) : []),
    ...(byDocument ? (["back", "back", "back", "goAdmin"] as const) : []),
    ...(stays ? [] : (["signIn", "signIn", "signIn", "signOut", "signOut", "revoke"] as const)),
    ...(["renew", "renew", "renew", "read", "read", "save", "go", "go", "dropSocket", "offline", "online"] as const),
    ...(["sleep", "sleep", "wake", "wake", "leave", "comeBack", "open", "close", "reload"] as const),
  ]);
  if (does === "back") return { does, from: pick(["cache", "server"]) };
  if (does === "signInAndLeave") return { does, as: pick(people), isKept: chance(0.5) };
  if (does === "signIn" || does === "goSignIn" || does === "revoke") return { does, as: pick(people) };
  if (does === "goSignOut") return { does, isCookieAlone: chance(0.5) };
  if (does === "signOut") return { does, by: pick(["setAuth", "resetAuth"]) };
  if (does === "renew") return chance(0.25) ? { does, ends: pick(["lost", "failed"] as const) } : { does };
  return { does };
};

const pauses = [0, 0, 0, 1, 5, 20, 60, 150, 400, 1_000, 3_000, 10_000, minute, 5 * minute, 12 * minute] as const;

/** Moves that begin once the ones before are over, as does the one after them, unless a walk is of `anyMoment`. */
const isAlone = ({ does }: WalkAct) =>
  ["signIn", "signOut", "revoke", "open", "reload", "back"].includes(does) || /^go.|AndLeave$/.test(does);

interface WalkOption {
  anyMoment?: boolean;
  byRedirect?: boolean;
  /** Pages are left and come back to as documents, also right after a sign-in, and an admin may be signed in as well. */
  byDocument?: boolean;
  /** One person is signed in all along. */
  stays?: boolean;
}

const movesOf = (dice: Dice, count: number, option: WalkOption): WalkMove[] => {
  const moves: WalkMove[] = [];
  for (const act of Array.from({ length: count }, () => actOf(dice, option))) {
    const last = moves.at(-1);
    const isFromRest = dice.chance(0.3) || (!option.anyMoment && (isAlone(act) || (last && isAlone(last))));
    moves.push({ after: isFromRest ? "rest" : dice.pick(pauses), tab: dice.below(3), ...act });
  }
  return moves;
};

export const walkOf = (seed: number, option: WalkOption = {}): SessionWalk => {
  const dice = diceOf(seed);
  const { pick, below, chance } = dice;
  const kind = pick(["cookie", "cookie", "cookie", "both", "page", "csr"] as const);
  const hasCookies = kind === "cookie" || kind === "both";
  return {
    kind,
    renews: hasCookies ? pick(["page", "page", "server", "both"] as const) : "page",
    lifeMs: pick([4, 10, 60]) * minute,
    tabs: 1 + below(3),
    opensAs: pick(["ann", "ann", option.stays ? "ann" : null]),
    ...(option.byDocument && chance(0.4) ? { hasAdmin: true } : {}),
    lags: Array.from({ length: 1 + below(5) }, () => pick([2, 5, 20, 40, 80, 300, 1_500])),
    moves: movesOf(dice, 1 + below(8), option),
  };
};

const simplerOf = (walk: SessionWalk): SessionWalk[] => {
  const { moves, lags } = walk;
  const withMove = (at: number, move: WalkMove) => ({
    ...walk,
    moves: moves.map((each, idx) => (idx === at ? move : each)),
  });
  return [
    ...moves.map((_, at) => ({ ...walk, moves: moves.toSpliced(at, 1) })),
    ...(walk.tabs > 1 ? [{ ...walk, tabs: walk.tabs - 1 }] : []),
    ...(walk.hasAdmin ? [{ ...walk, hasAdmin: false }] : []),
    ...(walk.renews === "both"
      ? [
          { ...walk, renews: "page" as const },
          { ...walk, renews: "server" as const },
        ]
      : []),
    ...(lags.length > 1 ? lags.map((_, at) => ({ ...walk, lags: lags.toSpliced(at, 1) })) : []),
    ...lags.flatMap((lag, at) => (lag > 20 ? [{ ...walk, lags: lags.with(at, 20) }] : [])),
    ...(walk.lifeMs < 60 * minute ? [{ ...walk, lifeMs: 60 * minute }] : []),
    ...moves.flatMap((move, at) => (move.after === "rest" ? [] : [withMove(at, { ...move, after: "rest" })])),
    ...moves.flatMap((move, at) => (move.does === "renew" && move.ends ? [withMove(at, omitEnds(move))] : [])),
    ...moves.flatMap((move, at) => (move.tab > 0 ? [withMove(at, { ...move, tab: move.tab - 1 })] : [])),
  ];
};

const omitEnds = ({ after, tab }: WalkMove): WalkMove => ({ after, tab, does: "renew" });

/** The smallest walk that still fails, one step simpler at a time. */
export const shrunkFrom = async (
  walk: SessionWalk,
  fails: (walk: SessionWalk) => Promise<boolean>,
): Promise<SessionWalk> => {
  for (const simpler of simplerOf(walk)) if (await fails(simpler)) return await shrunkFrom(simpler, fails);
  return walk;
};
