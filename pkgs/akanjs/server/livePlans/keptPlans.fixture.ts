import type { LivePlan, PlanAct, PlanList, PlanRow, PlanStep, PlanTab } from "./livePlan.fixture";

const row = (score: number, shelf = "todo", title = `tea ${score}`): PlanRow => ({
  shelf,
  title,
  score,
  owner: "nobody",
});
const stored = (...scores: number[]) => Object.fromEntries(scores.map((score, idx) => [`r${idx}`, row(score)]));
const list = (given: Partial<PlanList> = {}): PlanList => ({ slice: "inSpace", sort: "latest", limit: 2, ...given });
const tab = (shown: PlanList, given: Partial<PlanTab> = {}): PlanTab => ({
  as: null,
  lag: 0,
  ...given,
  lists: [shown],
});
const by = (page: number, act: PlanAct, given: Partial<PlanStep> = {}): PlanStep => ({
  page,
  act,
  waits: true,
  ...given,
});
const asked = (page: number, act: PlanAct, after = 0): PlanStep => ({ page, act, ...(after ? { after } : {}) });
const other = tab(list({ limit: 20 }));
const plan = (given: Pick<LivePlan, "pages" | "steps"> & Partial<LivePlan>): LivePlan => ({
  model: "planNote",
  rows: stored(5, 4, 3, 2),
  ...given,
});

/** The smallest plan of each fault a live list has had, which a few drawn plans would seldom meet. */
export const keptPlans: Record<string, LivePlan> = {
  "somebody removes a row of another page": plan({
    pages: [tab(list()), other],
    isSettled: true,
    steps: [by(1, { do: "remove", row: "r0" })],
  }),
  "every row of a page is removed while others wait behind it": plan({
    pages: [tab(list()), other],
    isSettled: true,
    steps: [by(1, { do: "remove", row: "r3" }), by(1, { do: "remove", row: "r2" })],
  }),
  "a person removes every row of their page while others wait behind it": plan({
    pages: [tab(list())],
    isSettled: true,
    steps: [by(0, { do: "remove", row: "r3" }), by(0, { do: "remove", row: "r2" })],
  }),
  "a row leaves the pages before one that was turned to past the end": plan({
    pages: [tab(list({ page: 4 })), other],
    isSettled: true,
    steps: [by(1, { do: "remove", row: "r3" })],
  }),
  "one's own new row belongs on another page": plan({
    pages: [tab(list({ sort: "byScore" }))],
    isSettled: true,
    steps: [by(0, { do: "create", row: "r4", data: row(0), slice: "inSpace" })],
  }),
  "a row falls past the last one shown": plan({
    pages: [tab(list({ sort: "byScore" })), other],
    isSettled: true,
    steps: [by(1, { do: "update", row: "r0", data: row(0) })],
  }),
  "more rows are loaded after one fell to the end": plan({
    pages: [tab(list({ sort: "byScore" })), other],
    steps: [by(1, { do: "update", row: "r0", data: row(0) }, { after: 30 }), by(0, { do: "more", slice: "inSpace" })],
  }),
  "a new row comes last on a page that rows have left": plan({
    pages: [tab(list({ sort: "byScore" })), other],
    isSettled: true,
    steps: [
      by(1, { do: "remove", row: "r0" }, { after: 30 }),
      by(1, { do: "create", row: "r4", data: row(1), slice: "inSpace" }),
    ],
  }),
  "a new row comes beside one that fell to the end": plan({
    rows: stored(5, 4, 3, 2, 2),
    pages: [tab(list({ sort: "byScore", limit: 3 })), other],
    isSettled: true,
    steps: [
      by(1, { do: "remove", row: "r0" }, { after: 30 }),
      by(1, { do: "update", row: "r2", data: row(0) }, { after: 30 }),
      by(1, { do: "create", row: "r5", data: row(1), slice: "inSpace" }),
    ],
  }),
  "the last row is shown changed ahead of the server": plan({
    pages: [tab(list({ sort: "byScore" }), { tardy: 40 })],
    isSettled: true,
    steps: [by(0, { do: "ahead", row: "r1", data: row(0) })],
  }),
  "the last row is shown changed ahead of the server in an order that events cannot place": plan({
    pages: [tab(list({ sort: "byTitle" }))],
    isSettled: true,
    steps: [by(0, { do: "ahead", row: "r2", data: row(9) })],
  }),
  "a row of a later page changes its place": plan({
    pages: [tab(list({ sort: "byScore", page: 2 })), other],
    isSettled: true,
    steps: [by(1, { do: "update", row: "r3", data: row(9) })],
  }),
  "somebody writes before one's own answer is there": plan({
    pages: [tab(list({ limit: 20 }), { tardy: 80 }), other],
    steps: [
      asked(0, { do: "update", row: "r0", data: row(1, "todo", "mint tea") }, 20),
      by(1, { do: "update", row: "r0", data: row(1, "todo", "milk tea") }),
    ],
  }),
  "a row leaves as it is loaded with more": plan({
    pages: [tab(list({ sort: "byScore" }), { tardy: 60 }), other],
    steps: [asked(0, { do: "more", slice: "inSpace" }, 25), by(1, { do: "remove", row: "r2" })],
  }),
  "a row comes between those being loaded with more": plan({
    rows: stored(9, 8, 6, 4, 2),
    pages: [tab(list({ sort: "byScore" }), { tardy: 60 }), other],
    steps: [
      asked(0, { do: "more", slice: "inSpace" }, 25),
      by(1, { do: "create", row: "r5", data: row(5), slice: "inSpace" }),
    ],
  }),
  "new rows go on coming above as older ones are loaded": plan({
    pages: [tab(list(), { tardy: 60 }), other],
    steps: [
      asked(0, { do: "more", slice: "inSpace" }, 25),
      by(1, { do: "create", row: "r4", data: row(1), slice: "inSpace" }, { after: 50 }),
      by(1, { do: "create", row: "r5", data: row(1), slice: "inSpace" }),
    ],
  }),
  "a row comes to the list left for another filter": plan({
    pages: [tab(list({ slice: "onShelf", arg: "todo" }), { commit: 60 }), other],
    steps: [
      by(0, { do: "arg", slice: "onShelf", arg: "done" }),
      by(1, { do: "create", row: "r4", data: row(1), slice: "inSpace" }),
    ],
  }),
  "another limit is chosen as a new row is to be read": plan({
    pages: [tab(list({ sort: "byTitle" })), other],
    steps: [
      by(1, { do: "create", row: "r4", data: row(1), slice: "inSpace" }),
      by(0, { do: "limit", slice: "inSpace", limit: 3 }),
    ],
  }),
  "a list is read while its socket is silent": plan({
    pages: [tab(list()), other],
    steps: [
      by(0, { do: "accept" }, { after: 100 }),
      by(0, { do: "strand" }, { after: 20 }),
      by(1, { do: "remove", row: "r0" }, { after: 60 }),
      by(0, { do: "refresh", slice: "inSpace" }, { after: 60 }),
    ],
  }),
  "a change shown ahead is taken back by a read that the line refuses": plan({
    pages: [tab(list()), other],
    steps: [
      by(0, { do: "refuse" }),
      by(0, { do: "ahead", row: "r3", data: row(9) }),
      by(1, { do: "remove", row: "r0" }),
    ],
  }),
  "row after row is written to a list that must be read for them": plan({
    pages: [tab(list({ sort: "byTitle", limit: 20 })), other],
    isSettled: true,
    steps: Array.from({ length: 16 }, (_, idx) =>
      asked(1, { do: "update", row: `r${idx % 4}`, data: row(idx % 7, "todo", `tea ${idx}`) }, 2),
    ),
  }),
};
