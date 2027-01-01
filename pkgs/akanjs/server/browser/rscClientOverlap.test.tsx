import "../../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { PendingNavigation } from "../../client/pendingNavigation";
import type { RedirectMethod } from "../../client/routeControl";
import { writePageCookie } from "../../common/pageStorage";
import {
  AKAN_RSC_CURRENT_ROUTE_HEADER,
  AKAN_RSC_RESPONSE_STATE_HEADER,
  encodeAkanRouterState,
} from "../shared/routeState";
import { encodeAkanRedirectDigest } from "../shared/rscHttp";
import { RscFetchFailed } from "./rscMoveErrors";

const origin = "http://localhost";
const headers = { "Content-Type": "text/x-component" };
const rowOf = (main: string) =>
  `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":"${main}"}]}]]}]\n`;
const stateOf = (href: string) =>
  encodeAkanRouterState({
    version: 1,
    href,
    routeId: href,
    segments: [
      { key: "root", path: "/", kind: "root-layout" },
      { key: href, path: href, kind: "page" },
    ],
  });
const pageOf = (href: string, text = href) =>
  new Response(rowOf(text), { headers: { ...headers, [AKAN_RSC_RESPONSE_STATE_HEADER]: stateOf(href) } });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => await act(async () => void (await sleep(20)));
const until = async (done: () => boolean) => {
  for (let turn = 0; !done(); turn += 1) {
    if (turn === 100) throw new Error(`still not so after ${turn} turns: ${done}`);
    await act(async () => void (await sleep(5)));
  }
};

/** An answer that waits: `end` lets it go on. */
const held = (answer: () => Response) => {
  const gate = Promise.withResolvers<void>();
  return {
    respond: async () => {
      await gate.promise;
      return answer();
    },
    end: async () => {
      gate.resolve();
      await settle();
    },
  };
};
/** A page that is drawn first, and says that it redirects once `end` is called. */
const redirectingLater = (location: string, method: RedirectMethod) => {
  const gate = Promise.withResolvers<void>();
  const digest = encodeAkanRedirectDigest({ location, method, status: 307 });
  const respond = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(rowOf("$L1")));
          await gate.promise;
          controller.enqueue(encoder.encode(`1:E${JSON.stringify({ digest })}\n`));
          controller.close();
        },
      }),
      { headers },
    );
  return { respond, end: () => gate.resolve() };
};

const served = new Map<string, () => Response | Promise<Response>>();
const asked: { path: string; search: string; isPartial: boolean; signal?: AbortSignal | null }[] = [];
const askedOf = (path: string) => asked.filter((request) => request.path === path);
const documents: string[] = [];
const spies: { mockRestore: () => void }[] = [];

const shown = () => document.querySelector("main")?.textContent;
const at = () => [shown(), window.location.pathname];
const move = async (href: string, options?: { shallow?: boolean }) =>
  await act(async () => await globalThis.__AKAN_RSC_NAVIGATE__?.(href, options));
/** Comes back before what `ask` asks for is answered; `ended` settles as that does. */
const begin = async (ask: () => Promise<unknown> | undefined) => {
  let ended: Promise<unknown> | undefined;
  await act(async () => {
    ended = ask();
    await sleep(5);
  });
  return { ended: async () => void (await act(async () => await ended)) };
};
const press = (href: string) => begin(() => globalThis.__AKAN_RSC_NAVIGATE__?.(href));
const startRefresh = () => begin(() => globalThis.__AKAN_RSC_REFRESH__?.());
const refresh = async (options?: { buildId?: number }) =>
  await act(async () => await globalThis.__AKAN_RSC_REFRESH__?.(options));
const back = async (expected: string) => {
  await act(async () => window.history.back());
  await until(() => shown() === expected);
};
const signIn = (account: string) => writePageCookie(`jwt:test=${account}; path=/`);

beforeAll(async () => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "test",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
  });
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/home`);
  Object.assign(globalThis, {
    TransformStream,
    __webpack_chunk_load__: async () => undefined,
    __webpack_require__: Object.assign(() => ({}), { u: () => "" }),
    __RSC_CHUNKS__: [[1, rowOf("/home")]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) => {
      const { pathname: path, search } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      asked.push({
        path,
        search,
        isPartial: new Headers(init?.headers).has(AKAN_RSC_CURRENT_ROUTE_HEADER),
        signal: init?.signal,
      });
      return (await served.get(path)?.()) ?? pageOf(path);
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/home</main></body>";
  await act(async () => void (await import("./rscClient")));
  await until(() => !!globalThis.__AKAN_RSC_NAVIGATE__);
  const noted = (href: string | URL) => void documents.push(String(href));
  spies.push(
    spyOn(window.location, "assign").mockImplementation(noted),
    spyOn(window.location, "replace").mockImplementation(noted),
    spyOn(console, "warn").mockImplementation(() => undefined),
  );
});
beforeEach(() => {
  asked.splice(0);
  documents.splice(0);
  window.dispatchEvent(new Event("pointerdown"));
});
afterEach(() => {
  served.clear();
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
});
afterAll(() => {
  for (const spy of spies) spy.mockRestore();
});

describe("rscClient redirect of the page on screen", () => {
  test("raised as a push stacks the page it leads to, and Back finds the page that raised it asked anew", async () => {
    const leaving = redirectingLater("/porch", "push");
    served.set("/hall", leaving.respond);
    await move("/hall");
    const entries = window.history.length;
    leaving.end();
    await until(() => shown() === "/porch");
    expect([at(), window.history.length]).toEqual([["/porch", "/porch"], entries + 1]);

    served.delete("/hall");
    await back("/hall");
    expect(askedOf("/hall")).toHaveLength(2);
  });

  test("whose page is not answered leaves the page, which is asked for again as the line returns", async () => {
    const leaving = redirectingLater("/unanswered", "replace");
    served.set("/study", leaving.respond);
    served.set("/unanswered", () => Promise.reject(new TypeError("Failed to fetch")));
    await move("/study");
    leaving.end();
    await until(() => askedOf("/unanswered").length === 1);
    await settle();
    expect([window.location.pathname, documents]).toEqual(["/study", []]);

    served.set("/study", () => pageOf("/study", "/study again"));
    await act(async () => void window.dispatchEvent(new Event("online")));
    await until(() => shown() === "/study again");
    expect(window.location.pathname).toBe("/study");
  });

  test("to a page that is not there loads its document, in the place of the page that raised it", async () => {
    const leaving = redirectingLater("/nowhere", "replace");
    served.set("/den", leaving.respond);
    served.set("/nowhere", () => new Response("0:null\n", { status: 404, headers }));
    await move("/den");
    leaving.end();
    await until(() => documents.length > 0);
    expect(documents).toEqual([`${origin}/nowhere`]);
    expect(window.location.pathname).toBe("/den");
  });

  test("raised by a refresh of it replaces it", async () => {
    await move("/loft");
    const entries = window.history.length;
    const leaving = redirectingLater("/cellar", "replace");
    served.set("/loft", leaving.respond);
    await startRefresh();
    leaving.end();
    await until(() => shown() === "/cellar");
    expect([at(), window.history.length]).toEqual([["/cellar", "/cellar"], entries]);
  });
});

describe("rscClient refresh beside a move", () => {
  test("by a new build cuts the move and draws the page on screen anew, at its own address", async () => {
    await move("/desk");
    const next = held(() => pageOf("/desk-next"));
    served.set("/desk-next", next.respond);
    const pressed = await press("/desk-next");
    expect(PendingNavigation.target()).toBe(`${origin}/desk-next`);

    served.set("/desk", () => pageOf("/desk", "/desk rebuilt"));
    await refresh({ buildId: 7 });
    expect(at()).toEqual(["/desk rebuilt", "/desk"]);
    await next.end();
    await pressed.ended();
    expect(at()).toEqual(["/desk rebuilt", "/desk"]);
    expect(askedOf("/desk-next")[0]?.signal?.aborted).toBe(true);
    expect(PendingNavigation.target()).toBeNull();
  });

  test("owed to a move that ends in a document load is dropped, and its caller is let go", async () => {
    await move("/bench");
    const next = held(() => new Response("another build", { status: 409 }));
    served.set("/bench-next", next.respond);
    const pressed = await press("/bench-next");
    let isLetGo = false;
    await begin(async () => {
      await globalThis.__AKAN_RSC_REFRESH__?.();
      isLetGo = true;
    });
    expect(isLetGo).toBe(false);

    await next.end();
    await pressed.ended();
    expect(documents).toEqual([`${origin}/bench-next`]);
    expect([isLetGo, askedOf("/bench").length]).toEqual([true, 1]);
  });

  test("is cut by a move made while it loads, and its page is asked for again on Back", async () => {
    await move("/shelf");
    const again = held(() => pageOf("/shelf", "/shelf late"));
    served.set("/shelf", again.respond);
    const refreshed = await startRefresh();
    await move("/shelf-next");
    await again.end();
    await refreshed.ended();
    expect(at()).toEqual(["/shelf-next", "/shelf-next"]);
    expect(askedOf("/shelf")[1]?.signal?.aborted).toBe(true);

    served.delete("/shelf");
    await back("/shelf");
    expect(askedOf("/shelf")).toHaveLength(3);
  });

  test("after a Back from a change in place asks for the page the address names, with no router yet to hear it", async () => {
    await move("/mill");
    await move("/mill?pane=a", { shallow: true });
    await act(async () => window.history.back());
    await until(() => window.location.search === "");
    await refresh();
    expect(asked.map(({ path, search }) => `${path}${search}`)).toEqual(["/mill", "/mill"]);
  });

  test("asked for twice draws the last answer, whichever comes first", async () => {
    await move("/lamp");
    const answers = [held(() => pageOf("/lamp", "first")), held(() => pageOf("/lamp", "second"))];
    let turn = 0;
    served.set("/lamp", () => answers[turn++]?.respond() ?? pageOf("/lamp"));
    const asks = [await startRefresh(), await startRefresh()];
    await answers[1]?.end();
    await until(() => shown() === "second");
    await answers[0]?.end();
    for (const ask of asks) await ask.ended();
    expect(at()).toEqual(["second", "/lamp"]);
  });
});

describe("rscClient account switch", () => {
  test("while a move loads lets it land, and the move after it is asked for whole and replays nothing", async () => {
    signIn("first");
    await move("/club");
    const next = held(() => pageOf("/club-plan"));
    served.set("/club-plan", next.respond);
    const pressed = await press("/club-plan");
    signIn("second");
    await next.end();
    await pressed.ended();
    expect(at()).toEqual(["/club-plan", "/club-plan"]);
    expect(askedOf("/club-plan")[0]?.isPartial).toBe(true);

    await move("/club");
    expect(askedOf("/club")).toHaveLength(2);
    expect(askedOf("/club")[1]?.isPartial).toBe(false);
    await move("/club-plan");
    expect(askedOf("/club-plan")).toHaveLength(2);
    expect(askedOf("/club-plan")[1]?.isPartial).toBe(true);
  });

  test("before a refresh forgets the kept pages with it", async () => {
    signIn("first");
    await move("/pier");
    await move("/dock");
    await move("/pier");
    expect(askedOf("/pier")).toHaveLength(1);
    await move("/dock");
    signIn("second");
    await refresh();
    expect(askedOf("/dock").at(-1)?.isPartial).toBe(false);
    await back("/pier");
    expect(askedOf("/pier")).toHaveLength(2);
  });

  test("before a change of the query in place asks for nothing, and the next move does", async () => {
    signIn("first");
    await move("/quay");
    await move("/mole");
    signIn("second");
    await move("/mole?tab=2", { shallow: true });
    expect(asked).toHaveLength(2);
    await move("/quay");
    expect(askedOf("/mole").map(({ isPartial }) => isPartial)).toEqual([true]);
    expect(askedOf("/quay").at(-1)?.isPartial).toBe(false);
    expect(asked).toHaveLength(3);
  });
});

describe("rscClient while somebody else signs in", () => {
  let who = "mina";
  beforeEach(() => {
    who = "mina";
    globalThis.__AKAN_PAGE_ASKED__ = () => {
      const asker = who;
      return { people: asker, signOuts: 0, isFormers: () => who !== asker };
    };
  });
  afterEach(() => {
    globalThis.__AKAN_PAGE_ASKED__ = undefined;
  });
  const entryNow = () => (window.history.state as { __akanRouter: { idx: number } }).__akanRouter.idx;
  /** A page that is answered at once and whose rows come as `end` is called. */
  const streamed = (path: string) => {
    const gate = Promise.withResolvers<void>();
    const text = `${who} at ${path}`;
    const respond = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          async start(controller) {
            await gate.promise;
            controller.enqueue(new TextEncoder().encode(rowOf(text)));
            controller.close();
          },
        }),
        { headers: { ...headers, [AKAN_RSC_RESPONSE_STATE_HEADER]: stateOf(path) } },
      );
    return { respond, end: () => gate.resolve() };
  };
  /** As `held`, for a test that looks at each drawing by itself. */
  const heldBack = (answer: () => Response) => {
    const gate = Promise.withResolvers<void>();
    return { respond: async () => await gate.promise.then(answer), end: () => gate.resolve() };
  };
  /** Serves the first answer as given and each one after it for whoever is there. */
  const serve = (path: string, first: () => Response | Promise<Response>) => {
    let turn = 0;
    served.set(path, () => (turn++ ? pageOf(path, `${who} at ${path}`) : first()));
  };
  const drawnUntil = async (last: string) => {
    const drawn: (string | null | undefined)[] = [];
    await until(() => {
      drawn.push(shown());
      return shown() === last;
    });
    return drawn;
  };

  test.each<[string, (path: string) => { respond: () => Response | Promise<Response>; end: () => unknown }]>([
    ["before it is answered", (path) => heldBack(() => pageOf(path, `mina at ${path}`))],
    ["before its rows come", streamed],
    ["before it is refused", () => heldBack(() => new Response(null, { status: 404 }))],
  ])("%s, asks for the page on its way as them, once", async (when, answerOf) => {
    const path = `/${when.replaceAll(" ", "-")}`;
    await move("/lobby");
    const entries = window.history.length;
    const first = answerOf(path);
    serve(path, first.respond);
    const pressed = await press(path);
    who = "joon";
    first.end();
    const drawn = await drawnUntil(`joon at ${path}`);
    await pressed.ended();

    expect(drawn.join()).not.toContain("mina");
    expect([at()[1], window.history.length, askedOf(path).length]).toEqual([path, entries + 1, 2]);
    expect(PendingNavigation.target()).toBeNull();
    await back("/lobby");
  });

  test("asks for a page of the browser's Back as them, at the entry it led to", async () => {
    await move("/shelf");
    const entry = entryNow();
    await move("/drawer");
    const first = heldBack(() => pageOf("/shelf", "mina at /shelf"));
    serve("/shelf", first.respond);
    signIn("other");
    await act(async () => window.history.back());
    await until(() => askedOf("/shelf").length === 2);
    who = "joon";
    first.end();
    const drawn = await drawnUntil("joon at /shelf");

    expect(drawn.join()).not.toContain("mina");
    expect([window.location.pathname, entryNow()]).toEqual(["/shelf", entry]);
  });

  test("asks for the page on screen as them, where it was being read again", async () => {
    await move("/table");
    const first = heldBack(() => pageOf("/table", "mina at /table"));
    serve("/table", first.respond);
    const refreshing = await startRefresh();
    who = "joon";
    first.end();
    const drawn = await drawnUntil("joon at /table");
    await refreshing.ended();

    expect(drawn.join()).not.toContain("mina");
    expect(askedOf("/table")).toHaveLength(3);
  });

  test.each(["answered", "drawn"])("leaves a move at that which another one took over before it was %s", async (by) => {
    const [left, taken] = [`/left-${by}`, `/taken-${by}`];
    const first = by === "answered" ? heldBack(() => pageOf(left, `mina at ${left}`)) : streamed(left);
    const second = heldBack(() => pageOf(taken, `mina at ${taken}`));
    serve(left, first.respond);
    serve(taken, second.respond);
    const moves = [await press(left), await press(taken)];
    who = "joon";
    first.end();
    await settle();
    expect([askedOf(left).length, askedOf(taken).length]).toEqual([1, 1]);

    second.end();
    await drawnUntil(`joon at ${taken}`);
    for (const pressed of moves) await pressed.ended();
    expect([askedOf(left).length, askedOf(taken).length]).toEqual([1, 2]);
  });

  test("hears that the line failed the page asked for as them", async () => {
    await move("/desk");
    const first = heldBack(() => pageOf("/chair", "mina at /chair"));
    let turn = 0;
    served.set("/chair", () => (turn++ ? Promise.reject(new TypeError("Failed to fetch")) : first.respond()));
    let failure: unknown;
    const pressed = await begin(async () => {
      await globalThis.__AKAN_RSC_NAVIGATE__?.("/chair").catch((error: unknown) => {
        failure = error;
      });
    });
    who = "joon";
    first.end();
    await pressed.ended();

    expect([at(), RscFetchFailed.isUnanswered(failure)]).toEqual([["/desk", "/desk"], true]);
    served.delete("/chair");
    await move("/desk");
  });

  test("lays the page of a move that ends as the same person as it came", async () => {
    const first = heldBack(() => pageOf("/bench", "mina at /bench"));
    serve("/bench", first.respond);
    const pressed = await press("/bench");
    who = "joon";
    who = "mina";
    first.end();
    await drawnUntil("mina at /bench");
    await pressed.ended();
    expect(askedOf("/bench")).toHaveLength(1);
  });
});
