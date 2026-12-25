import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { CsrPendingNavigation } from "./csrPendingNavigation";

let { client, close: closeFrame, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, close: closeFrame, drawnWithin, elapse, mountFrame } = frame);
  }),
);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const segments = ["a", "b", "c", "d", "e"] as const;
/** Mulberry32: the same seed plays the same moves. */
const dice = (seed: number) => {
  let at = seed;
  const roll = () => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit: number) => Math.floor(roll() * limit);
  const pick = <Item,>(items: readonly Item[]) => items[below(items.length)] as Item;
  return { roll, below, pick, chance: (odds: number) => roll() < odds };
};
type Dice = ReturnType<typeof dice>;

type Step =
  | { does: "wait"; ms: number }
  | { does: "redirect" | "replace"; to: string }
  | { does: "notFound" | "fail" | "refuse" | "never" | "return" };

const failures = (name: string) => Object.assign(new Error(`${name} broke`), {});
const refusal = () => Object.assign(new Error("Not found"), { statusCode: 404 });

/** How the last ask of each guard, render and layout stands, by its name. */
type Answers = Map<string, "asked" | "admitted" | "sentOn" | "failed">;
//? A plan's own: a guard of the last one may still be running.
let answers: Answers = new Map();
/** By name too, but of any ask: an entry the visitor comes back to still tells the error of its own. */
let failed = new Set<string>();
let stuck = new Set<string>();
let admitted = new Set<string>();

/** Answers whether it redirected, as a page knows that then returns nothing. */
const run = async (steps: Step[], name: string, sentOn: () => void, stops: () => void): Promise<boolean> => {
  const own = answers;
  let hasRedirected = false;
  for (const step of steps) {
    if (own !== answers) return hasRedirected;
    if (step.does === "wait") await wait(step.ms);
    else if (step.does === "redirect" || step.does === "replace") {
      if (!step.to.startsWith(`/${name[0]}`)) sentOn();
      hasRedirected ||= step.does === "redirect";
      client.router[step.does](step.to);
    } else if (step.does === "notFound") {
      hasRedirected = true;
      client.router.notFound();
    } else if (step.does === "fail") throw failures(name);
    else if (step.does === "refuse") throw refusal();
    else if (step.does === "never") {
      stops();
      await new Promise(() => undefined);
    } else return hasRedirected;
  }
  return hasRedirected;
};

const stepsOf = ({ pick, chance, below }: Dice): Step[] => {
  const steps: Step[] = [];
  while (steps.length < 5 && chance(0.75)) {
    const does = pick([
      ...(["wait", "wait", "wait", "redirect", "redirect", "replace"] as const),
      ...(["notFound", "fail", "refuse", "return"] as const),
      ...(chance(0.1) ? (["never"] as const) : []),
    ]);
    if (does === "wait") steps.push({ does, ms: pick([0, 1, 5, 20, 60, 200, 700, chance(0.2) ? 4000 : 40]) });
    else if (does === "redirect" || does === "replace")
      steps.push({ does, to: chance(0.1) ? `/${pick(segments)}?tab=${below(3)}` : `/${pick(segments)}` });
    else steps.push({ does });
  }
  return steps;
};

interface PlannedPage {
  segment: string;
  /** Draws even where it has sent the visitor on, as `router.redirect(…); return <Page />` does. */
  drawsAnyway: boolean;
  transition: "none" | "stack";
  cache: boolean;
  /** What the guard and the render do at each ask; the last one stands. */
  guard: Step[][] | null;
  render: Step[][] | null;
  layout: Step[][] | null;
}
type Act =
  | { does: "press" | "push" | "replace" | "redirect"; to: string }
  | { does: "back" | "browserBack" | "browserForward" | "refresh" | "account" };

interface Plan {
  opensOn: string;
  pages: PlannedPage[];
  acts: { after: number; act: Act }[];
}

const planOf = (seed: number): Plan => {
  const rolled = dice(seed);
  const { pick, chance, below } = rolled;
  const asks = () => Array.from({ length: 1 + below(3) }, () => stepsOf(rolled));
  const pages = segments.map((segment) => ({
    segment,
    transition: pick(["none", "none", "stack"] as const),
    cache: chance(0.3),
    guard: chance(0.65) ? asks() : null,
    render: chance(0.35) ? asks() : null,
    layout: chance(0.15) ? asks() : null,
    drawsAnyway: chance(0.25),
  }));
  const acts = Array.from({ length: below(7) }, () => ({
    after: pick([0, 5, 30, 100, 300, 900, 2500]),
    act: pick<() => Act>([
      ...Array.from({ length: 4 }, () => () => ({ does: "push" as const, to: `/${pick(segments)}` })),
      ...Array.from({ length: 3 }, () => () => ({ does: "press" as const, to: `/${pick(segments)}` })),
      () => ({ does: "replace", to: `/${pick(segments)}` }),
      () => ({ does: "redirect", to: `/${pick(segments)}` }),
      () => ({ does: "back" }),
      () => ({ does: "browserBack" }),
      () => ({ does: "browserForward" }),
      () => ({ does: "refresh" }),
      () => ({ does: "account" }),
    ])(),
  }));
  return { opensOn: `/en/${pick(segments)}`, pages, acts };
};

const startedAt = { ms: 0, seed: 0 };
const isTraced = () => startedAt.seed === Number(process.env.CSR_MODEL_SHOW);
const trace = (line: string) => {
  if (isTraced()) console.info(`T ${Date.now() - startedAt.ms} ${line}`);
};
const askedInTurn = (asks: Step[][] | null, name: string) => {
  if (!asks) return undefined;
  const [own, ownFailed, ownStuck, ownAdmitted] = [answers, failed, stuck, admitted];
  let asked = 0;
  return async () => {
    const steps = asks[Math.min(asked, asks.length - 1)] ?? [];
    asked += 1;
    const ask = asked;
    trace(`${name} asked ${ask}: ${steps.map((step) => Object.values(step).join(" ")).join(", ")}`);
    const answer = (as: "admitted" | "sentOn" | "failed") => {
      trace(`${name} ${as} ${ask}`);
      if (as === "failed") ownFailed.add(name);
      if (as === "admitted") ownAdmitted.add(name);
      if (ask !== asked || own.get(name) !== "asked") return;
      own.set(name, as);
    };
    own.set(name, "asked");
    return await run(
      steps,
      name,
      () => answer("sentOn"),
      () => void ownStuck.add(name),
    ).then(
      (hasRedirected) => {
        answer("admitted");
        return hasRedirected;
      },
      (error: unknown) => {
        answer("failed");
        throw error;
      },
    );
  };
};

const screenOf = (page: PlannedPage): Screen => {
  const { segment } = page;
  const [guard, layout, render] = (["guard", "layout", "render"] as const).map((part) =>
    askedInTurn(page[part], `${segment}'s ${part}`),
  );
  //? `return router.redirect()` answers `undefined`, a page written with its own `null` that.
  const isNull = page.cache;
  return {
    segment,
    transition: page.transition,
    cache: page.cache,
    guard: guard && (async () => void (await guard())),
    layout: layout && (async () => void (await layout())),
    loading: () => <i data-loading="">…</i>,
    ...(render
      ? {
          draw: async () => {
            const hasRedirected = await render();
            return page.drawsAnyway || !hasRedirected ? <main>{segment}</main> : isNull ? null : undefined;
          },
        }
      : {}),
  };
};

let accounts = 0;
const tap = () => void window.dispatchEvent(new Event("pointerdown"));
const perform = (act: Act) => {
  const { router } = client;
  if (act.does === "press" || act.does === "push" || act.does === "back") tap();
  if (act.does === "press") VisitorMove.make(() => router.push(act.to));
  else if (act.does === "push" || act.does === "replace" || act.does === "redirect") router[act.does](act.to);
  else if (act.does === "back") router.back();
  else if (act.does === "browserBack") window.history.back();
  else if (act.does === "browserForward") window.history.forward();
  else if (act.does === "refresh") router.refresh();
  else client.setAuth({ jwt: `x.${btoa(JSON.stringify({ self: ++accounts }))}.y` });
};

const logged: string[] = [];
const endings = new Map<string, number[]>();

/** Whether the pages, once each guard has come to its last answer, can lead from one of them back to it. */
const goesRound = (pages: PlannedPage[]) =>
  pages.some((page) => goesOnAfterMove(page) || leadsBackTo(pages, page.segment));
//? Such a guard cannot be named for the move, and sent back to the page on screen its page is asked again and again.
const goesOnAfterMove = ({ guard, layout, render }: PlannedPage) =>
  [guard, layout, render].some((asks) => {
    const steps = asks?.at(-1) ?? [];
    const movedAt = steps.findIndex((step) => "to" in step || step.does === "notFound");
    return movedAt >= 0 && steps.slice(movedAt).some((step) => step.does === "wait");
  });
const leadsBackTo = (pages: PlannedPage[], segment: string): boolean => {
  const targetsOf = (from: string) => {
    const page = pages.find((each) => each.segment === from);
    return [page?.guard, page?.layout, page?.render].flatMap((asks) =>
      (asks?.at(-1) ?? []).flatMap((step) => ("to" in step ? [step.to.slice(1, 2)] : [])),
    );
  };
  const seen = new Set<string>();
  const open = targetsOf(segment);
  for (let at = open.pop(); at && !seen.has(segment); at = open.pop())
    if (!seen.has(at)) {
      seen.add(at);
      open.push(...targetsOf(at));
    }
  return seen.has(segment);
};

/** What is wrong with a page that is neither empty nor loading: it may tell an error for no reason, or draw past a no. */
const misjudged = (pages: PlannedPage[], segment: string, isError: boolean): string | null => {
  const names = ["guard", "layout", "render"].map((part) => `${segment}'s ${part}`);
  const guarded = answers.get(`${segment}'s guard`) ?? "admitted";
  const told = logged.findLast((line) => line.includes(segment === "404" ? "/:lang/*" : `/${segment}`)) ?? "";
  //? A layer that fails before React ran its effects tells its error on screen alone.
  const isRound = told ? told.includes("in a row redirected") : goesRound(pages);
  const ending = !isError ? "drawn" : told.includes("has not answered") ? "unanswered" : isRound ? "round" : "failed";
  endings.set(ending, [...(endings.get(ending) ?? []), startedAt.seed]);
  if (ending === "unanswered" && !names.some((name) => stuck.has(name))) return "waits for nothing";
  if (ending === "round" && !goesRound(pages)) return "a round nobody goes";
  if (ending === "failed" && !names.some((name) => failed.has(name))) return "an error nobody threw";
  if (ending !== "drawn" || guarded === "admitted") return null;
  if (!admitted.has(`${segment}'s guard`)) return `drawn past a guard that ${guarded}`;
  //? An entry let in and gone back to, after another entry of its route was refused: `DOUBTS` lists it for a reader.
  endings.set("DOUBTS", [...(endings.get("DOUBTS") ?? []), startedAt.seed]);
  return null;
};

const play = async (plan: Plan) => {
  startedAt.ms = Date.now();
  answers = new Map();
  failed = new Set();
  stuck = new Set();
  admitted = new Set();
  logged.length = 0;
  tap();
  const frame = mountFrame(plan.opensOn, plan.pages.map(screenOf));
  for (const { after, act: does } of plan.acts) {
    await drawnWithin(after);
    trace(`act ${JSON.stringify(does)} on ${frame.stack()?.join(" ")} at ${frame.seen.latest?.location.pathname}`);
    await act(async () => perform(does));
  }
  await drawnWithin(12_000);
  //? Until nothing has moved for longer than the notice of a page that never answers takes. Twenty turns of pages that
  //? answer slowly are long, and end on an error all the same.
  let moves = client.router.navigationCount();
  let still = 0;
  for (let waited = 0; still < 90_000 && waited < 900_000; waited += 1_000) {
    await elapse(1_000);
    const made = client.router.navigationCount();
    still = made === moves ? still + 1_000 : 0;
    moves = made;
  }
  const page = frame.container.querySelector('[data-page-type="current"]');
  const isLoading = !!page?.querySelector("[data-loading]");
  const segment = frame.seen.latest?.location.pathname.split("/")[2] ?? "";
  const isError = frame.isErrorShown();
  const fault =
    still < 90_000
      ? "circle"
      : isLoading && !isError
        ? "waits for ever"
        : frame.text() === ""
          ? "blank"
          : misjudged(plan.pages, segment, isError);
  trace(
    `ends with ${fault} on ${frame.stack()?.join(" ")} at ${frame.seen.latest?.location.pathname} ${frame.container.innerHTML}`,
  );
  return fault && `${fault} at ${frame.seen.latest?.location.pathname}`;
};

//? Ahead of the plans, whose guards may never answer: such a run counts as one that may have asked for a move.
describe("a visitor sent about while a guard runs", () => {
  beforeEach(tap);
  const slowly = (ms: number) => async () => await wait(ms);

  test("pages that send the visitor round for ever end on an error, and a later visit is asked again", async () => {
    const quiet = spyOn(Logger, "error").mockImplementation(() => undefined);
    let isOpen = false;
    const asked: string[] = [];
    const sendingTo = (segment: string, to: string) => () => {
      asked.push(segment);
      if (!isOpen) client.router.redirect(to);
    };
    const frame = mountFrame("/en/feed", [
      { segment: "feed" },
      { segment: "home", guard: sendingTo("home", "/start") },
      { segment: "start", guard: sendingTo("start", "/home") },
    ]);
    await drawnWithin(50);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(4000);
    expect(frame.isErrorShown()).toBe(true);
    expect(asked).toHaveLength(20);
    expect(String(quiet.mock.calls.at(-1)?.[0])).toContain("20 pages in a row redirected");
    quiet.mockRestore();

    isOpen = true;
    tap();
    await act(async () => frame.container.querySelector<HTMLElement>('[data-page-type="current"] button')?.click());
    await drawnWithin(500);
    expect(frame.isErrorShown()).toBe(false);
    expect(frame.text()).toBe(frame.seen.latest?.location.pathname.slice("/en/".length) ?? "");
  });

  test("a redirect nobody can be named for to the page on its way leaves that page to draw", async () => {
    const frame = mountFrame("/en/feed", [{ segment: "feed" }, { segment: "home", guard: slowly(300) }]);
    await act(async () => void client.router.push("/home"));
    for (let sent = 0; sent < 3; sent++) {
      await drawnWithin(75);
      await act(async () => void client.router.redirect("/home"));
    }
    await drawnWithin(1000);
    expect([frame.text(), frame.stack()]).toEqual(["home", ["/en/feed", "/en/home"]]);
  });

  test("a page pressed, passed over and pressed again asks its guard once, and a move that may be the guard's twice", async () => {
    const asksOf = async (move: (to: string) => void) => {
      let asks = 0;
      const frame = mountFrame("/en/feed", [
        { segment: "feed" },
        {
          segment: "home",
          cache: true,
          guard: async () => {
            asks += 1;
            await wait(300);
          },
        },
        { segment: "news", guard: slowly(300) },
      ]);
      for (const to of ["/home?tab=1", "/news", "/home?tab=1"]) {
        await act(async () => move(to));
        await drawnWithin(100);
      }
      await drawnWithin(1500);
      expect(frame.text()).toBe("home");
      await closeFrame();
      return asks;
    };
    const { router } = client;
    const pressed = await asksOf((to) => VisitorMove.make(() => router.replace(to)));
    expect([pressed, await asksOf((to) => void router.replace(to))]).toEqual([1, 2]);
  });

  test("a redirect back to the page on screen drops the page on its way for good", async () => {
    const frame = mountFrame("/en/feed", [{ segment: "feed" }, { segment: "home", guard: slowly(300) }]);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(100);
    await act(async () => void client.router.redirect("/feed"));
    await drawnWithin(1000);
    expect([frame.text(), frame.stack()]).toEqual(["feed", ["/en/feed"]]);
  });

  test("the browser's Back pressed as a page plays its leave takes one page off, not two", async () => {
    const frame = mountFrame("/en/feed", [
      { segment: "feed" },
      { segment: "home", transition: "stack" },
      { segment: "news", transition: "stack" },
    ]);
    for (const to of ["/home", "/news"]) {
      await act(async () => void client.router.push(to));
      await drawnWithin(1000);
    }
    await act(async () => void client.router.back());
    await drawnWithin(50);
    await act(async () => window.history.back());
    await drawnWithin(1500);
    expect(
      frame
        .stack()
        ?.slice(0, (frame.seen.latest?.history.current.idx ?? 0) + 1)
        .at(-1),
    ).toBe(frame.seen.latest?.location.pathname);
    expect(frame.text()).toBe(frame.seen.latest?.location.pathname.slice("/en/".length) ?? "");
    expect(window.location.pathname).toBe(frame.seen.latest?.location.pathname ?? "");
  });

  test("the browser's Forward pressed as its Back plays the page's leave ends on the page the address names", async () => {
    const frame = mountFrame("/en/feed", [{ segment: "feed" }, { segment: "home", transition: "stack" }]);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(1000);
    await act(async () => window.history.back());
    await act(async () => window.history.forward());
    await drawnWithin(1500);
    expect(window.location.pathname).toBe("/en/home");
    expect([frame.text(), frame.seen.latest?.location.pathname]).toEqual(["home", "/en/home"]);
  });

  test("a link pressed while a Back plays the page's leave opens once drawn, over the page the Back leads to", async () => {
    for (const goBack of [() => client.router.back(), () => window.history.back()]) {
      const frame = mountFrame("/en/feed", [
        { segment: "feed" },
        { segment: "home", transition: "stack" },
        { segment: "news", guard: slowly(400) },
      ]);
      await act(async () => void client.router.push("/home"));
      await drawnWithin(1000);
      await act(async () => void goBack());
      await drawnWithin(25);
      await act(async () => void client.router.push("/news"));
      await drawnWithin(600);
      expect([frame.text(), window.location.pathname]).toEqual(["news", "/en/news"]);
      const { prevLocation } = frame.seen.latest ?? {};
      expect([frame.stack(), prevLocation?.pathname]).toEqual([["/en/feed", "/en/news"], "/en/feed"]);
      await closeFrame();
    }
  });

  test("a tab left and come back to in one step is no longer on its way", async () => {
    const frame = mountFrame("/en/feed", [
      { segment: "feed", cache: true },
      { segment: "home", cache: true },
    ]);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(1000);
    await act(async () => {
      client.router.replace("/feed");
      client.router.replace("/home");
    });
    await drawnWithin(1000);
    expect(frame.text()).toBe("home");
    expect(CsrPendingNavigation.target()).toBeUndefined();
  });

  test("a page the browser's Forward returns to before React saw it leave asks the guard given up on the way", async () => {
    const frame = mountFrame("/en/feed", [
      { segment: "feed" },
      { segment: "home", transition: "stack", guard: slowly(300) },
      { segment: "news", transition: "stack" },
    ]);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(150);
    await act(async () => void client.router.redirect("/news"));
    await drawnWithin(25);
    await act(async () => window.history.back());
    await drawnWithin(100);
    await act(async () => window.history.forward());
    //? In one turn of React, as on a busy phone: the leave ends and the Forward lands.
    await elapse(1000);
    await drawnWithin(1000);
    expect([frame.text(), frame.stack()]).toEqual(["home", ["/en/feed", "/en/home"]]);
  });

  test("a guard that never answers gets a notice after a minute, and its late answer still opens the page", async () => {
    const quiet = spyOn(Logger, "error").mockImplementation(() => undefined);
    let answer: () => void = () => undefined;
    const frame = mountFrame("/en/feed", [
      { segment: "feed" },
      { segment: "home", guard: () => new Promise<void>((resolve) => (answer = resolve)) },
    ]);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(59_000);
    expect(frame.isErrorShown()).toBe(false);
    await drawnWithin(5_000);
    expect(frame.isErrorShown()).toBe(true);
    expect(quiet.mock.calls.map(([line]) => String(line))).toEqual([
      "/:lang/home has not answered for 60 s: a guard or a render of it is still waiting",
    ]);

    await act(async () => answer());
    await drawnWithin(100);
    expect([frame.isErrorShown(), frame.text()]).toEqual([false, "home"]);
    quiet.mockRestore();
  });

  test("a crash no boundary of the app catches costs the page alone, and its retry draws it again", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    let isBroken = true;
    const Crash = () => {
      if (isBroken) throw new Error("this page broke");
      return <main>home</main>;
    };
    const frame = mountFrame("/en/feed", [
      { segment: "feed" },
      { segment: "home", draw: async () => <Crash /> },
      { segment: "news" },
    ]);
    await act(async () => void client.router.push("/home"));
    await drawnWithin(200);
    expect(frame.isErrorShown()).toBe(true);

    isBroken = false;
    await act(async () => frame.container.querySelector<HTMLElement>('[data-page-type="current"] button')?.click());
    await drawnWithin(100);
    expect(frame.text()).toBe("home");
    isBroken = true;
    await act(async () => void client.router.push("/feed"));
    await drawnWithin(200);
    expect([frame.isErrorShown(), frame.text()]).toEqual([false, "feed"]);

    await act(async () => void client.router.push("/home"));
    await drawnWithin(200);
    expect(frame.isErrorShown()).toBe(true);
    await act(async () => void client.router.push("/news"));
    await drawnWithin(200);
    isBroken = false;
    await act(async () => void client.router.back());
    await drawnWithin(1000);
    expect([frame.isErrorShown(), frame.text()]).toEqual([false, "home"]);
    quiet.mockRestore();
  });
});

test("React draws again in a root an uncaught error emptied, which the failure screen of a CSR app rests on", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const Broken = () => {
    throw new Error("the frame broke");
  };
  await expect(async () => await act(async () => root.render(<Broken />))).toThrow("the frame broke");
  expect(container.textContent).toBe("");
  await act(async () => root.render(<p>again</p>));
  expect(container.textContent).toBe("again");
  await act(async () => root.unmount());
});

describe("the page the visitor ends on", () => {
  const first = Number(process.env.CSR_MODEL_SEED ?? 1);
  const count = Number(process.env.CSR_MODEL_RUNS ?? 150);
  test(`is drawn or tells an error, whatever ${count} random plans do`, async () => {
    const quiet = [
      //? Without the stack, whose file names read as pages.
      spyOn(Logger, "error").mockImplementation(
        (message: unknown) => void logged.push(String(message).split("\n")[0] ?? ""),
      ),
      spyOn(Logger, "warn").mockImplementation(() => undefined),
      spyOn(Logger, "info").mockImplementation(() => undefined),
    ];
    const faults: string[] = [];
    for (let seed = first; seed < first + count; seed++) {
      const plan = planOf(seed);
      startedAt.seed = seed;
      const fault = await play(plan).catch((error: unknown) => {
        if (isTraced())
          for (const each of error instanceof AggregateError ? error.errors : [error])
            console.info("CRASH", (each as Error).stack);
        return `crashed: ${String(error).split("\n")[0]}`;
      });
      if (fault) faults.push(`${seed}: ${fault}`);
      //? Its guards still running are over with it, as with a page that is gone.
      answers = new Map();
      await closeFrame().catch(() => undefined);
    }
    for (const spy of quiet) spy.mockRestore();
    if (process.env.CSR_MODEL_RUNS)
      for (const [ending, seeds] of endings)
        console.info(`ENDS ${seeds.length} ${ending}: ${seeds.slice(0, 8).join(" ")}`);
    if (faults.length) {
      const kinds = Map.groupBy(faults, (fault) => fault.replace(/^\d+: /, "").replace(/ at \/.*/, ""));
      console.info(`FAULTS ${faults.length} of ${count}`);
      for (const [kind, of] of kinds)
        console.info(
          `FAULTS ${of.length} ${kind}: ${of
            .slice(0, 12)
            .map((at) => at.split(":")[0])
            .join(" ")}`,
        );
    }
    expect(faults).toEqual([]);
  }, 3_600_000);
});
