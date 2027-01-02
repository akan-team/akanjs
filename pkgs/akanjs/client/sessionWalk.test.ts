import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setTestEnv } from "../store/store.fixture";

setTestEnv("sessionWalk");
const { SessionWalker } = await import("./sessionWalk.fixture");
const { shrunkFrom, walkOf } = await import("./sessionWalkPlan.fixture");
type SessionWalk = ReturnType<typeof walkOf>;

const minute = 60_000;
const found: [string, SessionWalk][] = [
  [
    "a session that ended while its page stood open, and that the server renews with the next page",
    {
      kind: "cookie",
      renews: "server",
      lifeMs: 4 * minute,
      tabs: 1,
      opensAs: "ann",
      lags: [20],
      moves: [{ after: 12 * minute, tab: 0, does: "go" }],
    },
  ],
  [
    "the same beside a token that the page was handed at sign-in",
    {
      kind: "both",
      renews: "server",
      lifeMs: 10 * minute,
      tabs: 1,
      opensAs: null,
      lags: [2],
      moves: [
        { after: "rest", tab: 0, does: "signIn", as: "ann" },
        { after: 12 * minute, tab: 0, does: "go" },
      ],
    },
  ],
  [
    "a session that ended while there was no line, and that another tab renews",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 4 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [20],
      moves: [
        { after: "rest", tab: 0, does: "offline" },
        { after: 5 * minute, tab: 0, does: "go" },
      ],
    },
  ],
  [
    "a page asked for again while another tab signs somebody else in",
    {
      kind: "page",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [5],
      moves: [
        { after: "rest", tab: 1, does: "signIn", as: "bob" },
        { after: 0, tab: 0, does: "reload" },
      ],
    },
  ],
  [
    "a tab opened while another one signs somebody else in",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 1,
      opensAs: "ann",
      lags: [300],
      moves: [
        { after: "rest", tab: 0, does: "signIn", as: "bob" },
        { after: 60, tab: 0, does: "open" },
      ],
    },
  ],
  [
    "a tab that stays open while a redirect signs somebody else in",
    {
      kind: "page",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [2],
      moves: [{ after: "rest", tab: 0, does: "goSignIn", as: "bob" }],
    },
  ],
  [
    "a page that begins as another tab, where nobody is signed in, signs out the one a redirect has just signed in",
    {
      kind: "page",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: null,
      lags: [1_500, 20],
      moves: [
        { after: "rest", tab: 1, does: "signOut", by: "setAuth" },
        { after: 5, tab: 0, does: "goSignIn", as: "bob" },
      ],
    },
  ],
  [
    "a page that is left right after its sign-in, and come back to as the document of the one before",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [20],
      moves: [
        { after: "rest", tab: 0, does: "signInAndLeave", as: "bob" },
        { after: "rest", tab: 1, does: "back", from: "cache" },
      ],
    },
  ],
  [
    "a page that is left right after its sign-out, and come back to as the document of the one before",
    {
      kind: "both",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 3,
      opensAs: "ann",
      lags: [20, 2],
      moves: [
        { after: "rest", tab: 0, does: "signOutAndLeave" },
        { after: "rest", tab: 2, does: "back", from: "cache" },
      ],
    },
  ],
  [
    "a tab that shows nobody while a redirect signs the person in whom another one had signed out",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [20, 40],
      moves: [
        { after: "rest", tab: 0, does: "goSignOut" },
        { after: "rest", tab: 0, does: "goSignIn", as: "ann" },
      ],
    },
  ],
  [
    "a tab that shows nobody while one redirect signs somebody in and the next one takes the cookies back",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: null,
      lags: [20],
      moves: [
        { after: "rest", tab: 1, does: "goSignIn", as: "ann" },
        { after: "rest", tab: 1, does: "goSignOut", isCookieAlone: true },
      ],
    },
  ],
  [
    "a tab that was told of a sign-out, where only the first page of a new one finds whom a redirect signed in",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [40],
      moves: [
        { after: "rest", tab: 0, does: "signOut", by: "resetAuth" },
        { after: "rest", tab: 0, does: "goSignIn", as: "bob" },
        { after: 150, tab: 0, does: "offline" },
        { after: "rest", tab: 0, does: "signOut", by: "setAuth" },
      ],
    },
  ],
  [
    "a page that is left right after its sign-in, and that Back shows as it was",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 1,
      opensAs: "ann",
      lags: [20],
      moves: [
        { after: "rest", tab: 0, does: "signInAndLeave", as: "bob", isKept: true },
        { after: "rest", tab: 0, does: "comeBack" },
      ],
    },
  ],
  [
    "a page that Back shows as it was, after a page that nobody was signed in to signed them out",
    {
      kind: "both",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 1,
      opensAs: "ann",
      lags: [20],
      moves: [
        { after: "rest", tab: 0, does: "goSignOut", isCookieAlone: true },
        { after: "rest", tab: 0, does: "signOutAndLeave" },
        { after: "rest", tab: 0, does: "back", from: "cache" },
        { after: "rest", tab: 0, does: "back", from: "cache" },
      ],
    },
  ],
  [
    "a page that signs out before its sign-in is answered, and stands still until both are",
    {
      kind: "both",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 1,
      opensAs: "ann",
      lags: [20, 1_500],
      moves: [
        { after: "rest", tab: 0, does: "signOut", by: "resetAuth" },
        { after: "rest", tab: 0, does: "signIn", as: "ann" },
        { after: 60, tab: 0, does: "signOut", by: "resetAuth" },
        { after: 0, tab: 0, does: "sleep" },
        { after: "rest", tab: 0, does: "renew" },
      ],
    },
  ],
  [
    "a tab that is on its way over a sign-in as another one begins to show nobody",
    {
      kind: "page",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [20, 1_500, 20, 80],
      moves: [
        { after: "rest", tab: 0, does: "goSignOut", isCookieAlone: true },
        { after: 400, tab: 2, does: "goSignIn", as: "ann" },
      ],
    },
  ],
  [
    "a tab that shows nobody where the page after a sign-in never arrives, and a new tab finds the person",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: null,
      lags: [40, 1_500, 5],
      moves: [
        { after: "rest", tab: 0, does: "goSignIn", as: "ann" },
        { after: 150, tab: 0, does: "offline" },
        { after: "rest", tab: 0, does: "save" },
      ],
    },
  ],
  [
    "a tab that reads something as another one signs somebody else in, and before it can be told",
    {
      kind: "page",
      renews: "page",
      lifeMs: 60 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [1_500],
      moves: [
        { after: "rest", tab: 0, does: "signIn", as: "bob" },
        { after: 3_000, tab: 0, does: "online" },
        { after: 0, tab: 1, does: "read" },
      ],
    },
  ],
];

const runs = Math.min(Number(process.env.CSR_MODEL_RUNS ?? 150), 5_000);
const firstSeed = Number(process.env.CSR_MODEL_SEED ?? 1);
//? Each page that begins as a document runs the whole client anew, which takes several times as long.
const documentRuns = Math.min(runs, 1_250);

/**
 * Tabs of one browser, each with the real client, against a server and a network that only this file knows. A walk ends
 * with a new tab, and every other one has to be where that one is: who is signed in, whom its page was drawn for, whom
 * its calls are answered for, and which rooms it hears.
 */
describe("who is signed in, over the tabs, sockets and requests of a browser", () => {
  let walker: Awaited<ReturnType<typeof SessionWalker.start>>;
  beforeAll(async () => {
    walker = await SessionWalker.start();
  });
  afterAll(() => walker.stop());

  test.each(found)("%s", async (_, walk) => {
    expect(await walker.faultOf(walk)).toBeNull();
    expect(walker.untold.size).toBe(0);
  });

  test.each(["cookie", "both", "page"] as const)(
    "pages that begin as a redirect moves the account end up drawn once more twice at most (%s)",
    async (kind) => {
      const plan = { kind, renews: "page", lifeMs: 60 * minute, tabs: 4, opensAs: "ann" } as const;
      const moves: SessionWalk["moves"] = [
        { after: "rest", tab: 0, does: "reload" },
        { after: 0, tab: 0, does: "goSignIn", as: "bob" },
        { after: 5, tab: 0, does: "reload" },
        { after: 60, tab: 0, does: "open" },
      ];
      for (const lags of [[20], [2, 300], [80, 5, 40], [1_500, 20]]) {
        expect(await walker.faultOf({ ...plan, lags, moves })).toBeNull();
        expect(Math.max(...walker.follows)).toBeWithin(1, 3);
      }
    },
  );

  test("a tab that goes on reading for the former person once it was told of the next one is at fault", async () => {
    const walk: SessionWalk = {
      ...{ kind: "page", renews: "page", lifeMs: 60 * minute, tabs: 2, opensAs: "ann", lags: [20] },
      moves: [
        { after: "rest", tab: 0, does: "signIn", as: "bob" },
        { after: 500, tab: 1, does: "read" },
      ],
    };
    expect(await walker.faultOf(walk)).toBeNull();
    expect(await walker.faultOf(walk, { heedsAfterMs: 3_000 })).toBe("a read asked by bob was answered for ann");
  });

  test.each([
    [runs, "", {}],
    [runs, " whose account moves come at any moment", { anyMoment: true }],
    [runs, " where redirects sign people in and out as well", { anyMoment: true, byRedirect: true }],
    [
      documentRuns,
      " where pages are left right after a sign-in, and come back to as documents",
      { anyMoment: true, byRedirect: true, byDocument: true },
    ],
  ])(
    "%i random plans%s",
    async (count, _, option) => {
      for (let seed = firstSeed; seed < firstSeed + count; seed += 1) {
        const walk = walkOf(seed, option);
        const fault = await walker.faultBesideFormer(walk);
        if (!fault) continue;
        const least = await shrunkFrom(walk, async (simpler) => !!(await walker.faultBesideFormer(simpler)));
        expect(`seed ${seed}: ${fault}\n${JSON.stringify(least)}`).toBe("");
      }
    },
    10 * minute,
  );

  test(
    `${documentRuns} random plans of one person cost no page and no \`akan:auth\` more than where no page knows whom it was drawn for`,
    async () => {
      for (let seed = firstSeed; seed < firstSeed + documentRuns; seed += 1) {
        const walk = walkOf(seed, { anyMoment: true, byDocument: true, stays: true });
        expect(await walker.faultOf(walk)).toBeNull();
        const { follows, toldByTabs, asked } = walker.cost;
        await walker.faultOf(walk, { isFormer: true });
        const { cost: former } = walker;
        const isMore = follows > former.follows || toldByTabs > former.toldByTabs || asked > former.asked;
        expect(isMore ? `seed ${seed}: ${JSON.stringify(walk)}` : "").toBe("");
      }
    },
    5 * minute,
  );
});
