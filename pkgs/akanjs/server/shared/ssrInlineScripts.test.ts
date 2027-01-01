import { describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { ScriptPolicy } from "../scriptPolicy";
import { flightSanitizeCorpus } from "../web/flightSanitize.fixture";
import { sanitizeFlightForClientStream } from "../web/ssrFromRscRenderer";
import type { EarlyInputState } from "./earlyInput";
import { readBytes, streamOfChunks } from "./flightRows.fixture";
import {
  createInlineRscScript,
  createSoftRedirectScript,
  type SsrBootstrapData,
  SsrInlineScripts,
} from "./ssrInlineScripts";

const token = "tok3n_-A";
const chunkSizes = [3, 17, 256, Number.POSITIVE_INFINITY];

const cut = (bytes: Uint8Array, size: number): Uint8Array[] => {
  if (!Number.isFinite(size)) return [bytes];
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < bytes.byteLength; at += size) chunks.push(bytes.slice(at, at + size));
  return chunks;
};

const clientChunksOf = async (input: Uint8Array, size: number): Promise<Uint8Array[]> => {
  const reader = sanitizeFlightForClientStream(streamOfChunks(cut(input, size))).getReader();
  const chunks: Uint8Array[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  return chunks;
};

const bytesOf = ([type, data]: [1 | 3, string]): Uint8Array =>
  type === 1 ? new TextEncoder().encode(data) : Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

describe("a Flight chunk as a data block", () => {
  test("holds no character that could end the block or open markup, and reads back as the chunk's bytes", async () => {
    let blocks = 0;
    for (const [name, input] of Object.entries(flightSanitizeCorpus)) {
      for (const size of chunkSizes) {
        const chunks = await clientChunksOf(input, size);
        const page = chunks.map((chunk) => createInlineRscScript(chunk, token)).join("");
        const read = ScriptPolicy.inlineScriptsOf(page);
        const at = `${name} cut every ${size}`;

        expect(read.length, at).toBe(chunks.length);
        expect(ScriptPolicy.executableScriptsOf(page), at).toEqual([]);
        for (const [index, { attrs, text }] of read.entries()) {
          expect(attrs, at).toBe(` type="application/json" data-akan="${token}"`);
          expect(/[<>&\u2028\u2029]/.test(text), at).toBe(false);
          expect(bytesOf(JSON.parse(text)), at).toEqual(chunks[index] as Uint8Array);
          blocks += 1;
        }
        expect(await readBytes(streamOfChunks(read.map(({ text }) => bytesOf(JSON.parse(text))))), at).toEqual(
          await readBytes(sanitizeFlightForClientStream(streamOfChunks([input]))),
        );
      }
    }
    expect(blocks).toBeGreaterThan(100);
  }, 60_000);

  test("writes a late redirect's target as data, behind a refresh for a reader that runs no script", () => {
    const location = `/login?next=/a&label="x"</script><!--<script>`;
    const tags = createSoftRedirectScript({ type: "redirect", location, method: "push", status: 307 }, token);
    const [block] = ScriptPolicy.inlineScriptsOf(tags);

    expect(tags).toStartWith(
      '<noscript><meta http-equiv="refresh" content="0;url=/login?next=/a&amp;label=&quot;x&quot;',
    );
    expect(ScriptPolicy.inlineScriptsOf(tags)).toHaveLength(1);
    expect(/[<>&]/.test(block?.text ?? "<")).toBe(false);
    expect(JSON.parse(block?.text ?? "null")).toEqual(["redirect", "assign", location]);
  });
});

interface Booted {
  window: Window;
  self: Record<string, unknown>;
  document: Window["document"];
  moved: string[];
  flush: (blocks: string) => void;
}

//? A window of its own, never the global registration: that swaps in a TransformStream the Flight streams above
//? cannot pipe through.
const boot = (
  data: Partial<SsrBootstrapData> & { themeInit?: 1 },
  cookie = "",
  between = "",
  { dropsCookies = false }: { dropsCookies?: boolean } = {},
): Booted => {
  const jar = { cookie };
  const window = new Window({
    url: "http://localhost/en",
    settings: { disableJavaScriptFileLoading: true, handleDisabledFileLoadingAsSuccess: true },
  });
  const { document } = window;
  document.head.innerHTML = `<script type="application/json">${JSON.stringify({ token, modules: [], ...data })}</script>${between}<script type="text/plain" id="boot"></script>`;
  document.body.innerHTML = "<main>page</main>";
  const moved: string[] = [];
  let current: unknown = document.getElementById("boot");
  const self: Record<string, unknown> = {
    addEventListener: document.addEventListener.bind(document),
    removeEventListener: document.removeEventListener.bind(document),
  };
  const page = {
    get currentScript() {
      return current;
    },
    get cookie() {
      return jar.cookie;
    },
    set cookie(line: string) {
      if (!dropsCookies) jar.cookie = line;
    },
    documentElement: document.documentElement,
    head: document.head,
    //? A browser runs a script-created script as it loads until `async` is set false; happy-dom lacks that default.
    createElement: (tag: string) => {
      let isAsync = true;
      return Object.defineProperty(document.createElement(tag), "async", {
        get: () => isAsync,
        set: (value: boolean) => {
          isAsync = value;
        },
      });
    },
    querySelectorAll: (selector: string) => document.querySelectorAll(selector),
    querySelector: (selector: string) => document.querySelector(selector),
    getElementsByTagName: (name: string) => document.getElementsByTagName(name),
  };
  const view = {
    matchMedia: () => ({ matches: true }),
    location: {
      assign: (to: string) => moved.push(`assign ${to}`),
      replace: (to: string) => moved.push(`replace ${to}`),
      reload: () => moved.push("reload"),
    },
  };
  new Function("self", "document", "window", SsrInlineScripts.bootstrap)(self, page, view);
  return {
    window,
    self,
    document,
    moved,
    flush: (blocks) => {
      const holder = document.createElement("div");
      holder.innerHTML = `${blocks.replaceAll("<script>self.__AKAN_FLUSH__()</script>", "")}<script type="text/plain" data-flush></script>`;
      while (holder.firstChild) document.body.appendChild(holder.firstChild);
      current = document.body.lastElementChild;
      (self.__AKAN_FLUSH__ as () => void)();
    },
  };
};

const flight = (text: string, of = token) => createInlineRscScript(new TextEncoder().encode(text), of);

describe("the document's bootstrap script", () => {
  test("hands the page the values of the data block before it, and only those it names", () => {
    const { self } = boot({
      routeState: "state",
      dictionaryUrl: "/_akan/dict/en.js",
      importMapKey: "k1",
      prefix: { api: "/v1", ws: "/live" },
      drawnAt: 1_798_000_000_000,
      builtAt: 1_797_000_000_000,
      drawnFor: "a1",
      signOuts: 2,
    });

    expect({
      state: self.__AKAN_RSC_INITIAL_STATE__,
      dict: self.__AKAN_DICT_URL__,
      key: self.__AKAN_IMPORT_MAP_KEY__,
      prefix: self.__AKAN_PREFIX__,
      drawnAt: self.__AKAN_DRAWN_AT__,
      builtAt: self.__AKAN_BUILT_AT__,
      drawnFor: self.__AKAN_DRAWN_FOR__,
      signOuts: self.__AKAN_SIGN_OUTS__,
      chunks: self.__RSC_CHUNKS__,
      closed: self.__RSC_CLOSED__,
    }).toEqual({
      state: "state",
      dict: "/_akan/dict/en.js",
      key: "k1",
      prefix: { api: "/v1", ws: "/live" },
      drawnAt: 1_798_000_000_000,
      builtAt: 1_797_000_000_000,
      drawnFor: "a1",
      signOuts: 2,
      chunks: [],
      closed: false,
    });
    expect(boot({}).self.__AKAN_PREFIX__).toBeUndefined();
    expect(boot({}).self.__AKAN_HOST_COOKIES__).toBeUndefined();
    expect(["__AKAN_DRAWN_FOR__", "__AKAN_SIGN_OUTS__"].some((name) => name in boot({}).self)).toBe(false);
    expect(boot({ hostCookies: true }).self.__AKAN_HOST_COOKIES__).toBe(true);
    expect(boot({ hostCookies: false }).self.__AKAN_HOST_COOKIES__).toBe(false);
    const dropping = boot({ hostCookies: true }, "", "", { dropsCookies: true });
    expect(dropping.self.__AKAN_HOST_COOKIES__).toBeUndefined();
    expect(boot({}).self.__AKAN_RSC_INITIAL_NOT_FOUND__).toBeUndefined();
    expect(boot({ notFound: true }).self.__AKAN_RSC_INITIAL_NOT_FOUND__).toBe(true);
  });

  test("sets the system theme before the body paints, unless a theme cookie already chose", () => {
    const themeOf = ({ document }: Booted) => document.documentElement.getAttribute("data-theme");

    expect(themeOf(boot({ themeInit: 1 }))).toBe("dark");
    expect(themeOf(boot({ themeInit: 1 }, "a=1; theme=light"))).toBeNull();
    expect(themeOf(boot({}))).toBeNull();
  });

  test("keeps what a person does until the client code takes over, unless the page has none or it fails to load", () => {
    const heldBy = ({ self }: Booted) => (self.__AKAN_EARLY_INPUT__ as EarlyInputState | undefined)?.held.size;
    const press = ({ document }: Booted) => document.querySelector("main")?.click();

    const withoutClient = boot({});
    press(withoutClient);
    expect(heldBy(withoutClient)).toBeUndefined();

    const page = boot({ modules: ["/_akan/client/rsc.js"] });
    page.flush(SsrInlineScripts.startTags(token));
    press(page);
    expect(heldBy(page)).toBe(1);
    page.document.querySelector("script[src]")?.dispatchEvent(new page.window.Event("error"));
    page.document.body.click();
    expect(heldBy(page)).toBe(1);
  });

  describe("on a page whose first script does not load", () => {
    const entry = "http://localhost/_akan/client/rsc.js";
    const chunk = "http://localhost/_akan/client/chunk.js";
    const failOn = async (answerOf: (url: string) => number | null, storage: Storage, meanwhile?: string) => {
      const asked = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
        const status = answerOf(url);
        if (status === null) throw new TypeError("no line");
        return new Response(null, { status });
      }) as never);
      const stored = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
      Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage });
      try {
        const page = boot({ modules: [entry] }, "", `<link rel="modulepreload" href="${chunk}">`);
        page.flush(SsrInlineScripts.startTags(token));
        page.document.querySelector("script[src]")?.dispatchEvent(new page.window.Event("error"));
        if (meanwhile) page.document.dispatchEvent(new page.window.Event(meanwhile));
        await Bun.sleep(0);
        const whileAway = [...page.moved];
        page.document.dispatchEvent(Object.assign(new page.window.Event("pageshow"), { persisted: !!meanwhile }));
        await Bun.sleep(0);
        return meanwhile ? { whileAway, onceBack: page.moved } : page.moved;
      } finally {
        asked.mockRestore();
        if (stored) Object.defineProperty(globalThis, "sessionStorage", stored);
        else Reflect.deleteProperty(globalThis, "sessionStorage");
      }
    };
    const storageOf = () => new Window().sessionStorage as unknown as Storage;

    test("loads the page again when this server has no such file, one time for each build", async () => {
      const storage = storageOf();
      expect(await failOn(() => 404, storage)).toEqual(["reload"]);
      expect(await failOn(() => 404, storage)).toEqual([]);
      expect(await failOn((url) => (url === chunk ? 404 : 200), storageOf())).toEqual(["reload"]);
    });

    test.each(["beforeunload", "pagehide"])("lets a person go who presses a link meanwhile (%s)", async (leaving) => {
      const seen = await failOn(() => 404, storageOf(), leaving);
      expect(seen).toEqual({ whileAway: [], onceBack: ["reload"] });
    });

    test("stays as it is where the server has every file or cannot say", async () => {
      expect(await failOn(() => 200, storageOf())).toEqual([]);
      expect(await failOn(() => 503, storageOf())).toEqual([]);
      expect(await failOn(() => null, storageOf())).toEqual([]);
    });
  });

  test("reads each flush's blocks in order as they arrive, and starts the bootstrap modules before the last of them", () => {
    const { self, document, flush } = boot({ modules: ["/_akan/client/rsc.js"] });
    const started = () =>
      [...document.head.querySelectorAll('script[type="module"]')].map((script) => script.getAttribute("src"));

    flush(`${flight("first")}${flight("second")}`);
    expect(self.__RSC_CHUNKS__).toEqual([
      [1, "first"],
      [1, "second"],
    ]);
    expect(started()).toEqual([]);

    flush(SsrInlineScripts.startTags(token));
    expect(started()).toEqual(["/_akan/client/rsc.js"]);
    expect(self.__RSC_CLOSED__).toBe(false);

    flush(`${createInlineRscScript(new Uint8Array([0xff]), token)}${SsrInlineScripts.endTags(token)}`);
    expect(self.__RSC_CHUNKS__).toEqual([
      [1, "first"],
      [1, "second"],
      [3, "/w=="],
    ]);
    expect(self.__RSC_CLOSED__).toBe(true);
    expect(started()).toEqual(["/_akan/client/rsc.js"]);
  });

  test("inserts each bootstrap module as a module script that runs in the order written, not as each one loads", () => {
    const { document, flush } = boot({ modules: ["/_akan/client/first.js", "/_akan/client/second.js"] });

    flush(SsrInlineScripts.startTags(token));

    const inserted = [...document.head.querySelectorAll("script[src]")].map((script) => ({
      src: script.getAttribute("src"),
      type: script.getAttribute("type"),
      async: (script as unknown as { async: boolean }).async,
    }));
    expect(inserted).toEqual([
      { src: "/_akan/client/first.js", type: "module", async: false },
      { src: "/_akan/client/second.js", type: "module", async: false },
    ]);
  });

  describe("on a page whose late part has not come", () => {
    const late = () => {
      const page = boot({ modules: ["/_akan/client/rsc.js"] });
      page.document.body.innerHTML = '<main><!--$?--><template id="B:0"></template><i>loading</i><!--/$--></main>';
      page.flush(SsrInlineScripts.startTags(token));
      const started = () => page.document.head.querySelectorAll('script[type="module"]').length;
      const loading = () => page.document.querySelector("main > i")?.textContent;
      return { ...page, started, loading };
    };
    //* Time passes only where a test lets it.
    const onClock = (run: (pass: (ms: number) => void) => void) => {
      let now = 0;
      const due: { at: number; fire: () => void }[] = [];
      const timer = spyOn(globalThis, "setTimeout").mockImplementation(((
        timed: (...args: unknown[]) => void,
        ms = 0,
        ...args: unknown[]
      ) => due.push({ at: now + ms, fire: () => timed(...args) })) as never);
      const clock = spyOn(performance, "now").mockImplementation(() => now);
      try {
        run((ms) => {
          const until = now + ms;
          for (;;) {
            const next = due.sort((a, b) => a.at - b.at)[0];
            if (!next || next.at > until) break;
            due.shift();
            now = next.at;
            next.fire();
          }
          now = until;
        });
      } finally {
        timer.mockRestore();
        clock.mockRestore();
      }
    };

    test("starts the modules once the page has come whole, and only once", () => {
      onClock((pass) => {
        const { document, flush, started } = late();
        document.body.appendChild(document.createElement("p"));
        pass(20);
        expect(started()).toBe(0);
        flush(SsrInlineScripts.endTags(token));
        expect(started()).toBe(1);
        pass(10_000);
        expect(started()).toBe(1);
      });
    });

    test("starts them behind the loading view when the line goes dead in the middle of the part", () => {
      onClock((pass) => {
        const { document, started, loading } = late();
        const cut = document.createElement("div");
        cut.innerHTML = '<div hidden id="S:0"><section><p>half of';
        document.body.append(...cut.childNodes);
        pass(20);
        expect(started()).toBe(0);
        pass(20);
        expect(started()).toBe(1);
        expect(loading()).toBe("loading");
      });
    });

    test("starts them behind the loading view when the answer keeps dripping", () => {
      onClock((pass) => {
        const { self, flush, started, loading } = late();
        const drip = (times: number) => {
          for (let idx = 0; idx < times; idx += 1) {
            pass(12);
            flush(flight("row"));
          }
        };
        drip(40);
        expect(started()).toBe(0);
        drip(5);
        expect(started()).toBe(1);
        drip(400);
        expect(started()).toBe(1);
        expect(loading()).toBe("loading");
        expect(self.__RSC_CHUNKS__).toHaveLength(445);
      });
    });
  });

  test("hands a chunk that arrives after hydration began to the stream reading it", () => {
    const { self, flush } = boot({});
    const pushed: unknown[] = [];
    let closed = false;
    self.__RSC_PUSH__ = (type: number, data: string) => pushed.push([type, data]);
    self.__RSC_CLOSE__ = () => {
      closed = true;
    };

    flush(`${flight("late")}${SsrInlineScripts.endTags(token)}`);

    expect(pushed).toEqual([[1, "late"]]);
    expect(closed).toBe(true);
    expect(self.__RSC_CHUNKS__).toEqual([]);
  });

  test("reads no block that lacks the response's token, wherever the page put it", () => {
    const { self, moved, flush } = boot({});
    const echoed = `<script type="application/json" data-akan="guess">["redirect","replace","https://elsewhere.example"]</script>`;

    flush(`${echoed}<script type="application/json">[1,"echoed"]</script>${flight("echoed", "")}${flight("own")}`);

    expect(self.__RSC_CHUNKS__).toEqual([[1, "own"]]);
    expect(moved).toEqual([]);
  });

  test("finds its data block and its Flight blocks around elements something else added as the document arrived", () => {
    const { self, flush } = boot({ routeState: "kept" }, "", '<style></style><meta name="extension">');

    flush(`${flight("one")}<div id="extension"></div>${flight("two")}<span></span>`);
    flush(flight("three"));

    expect(self.__AKAN_RSC_INITIAL_STATE__).toBe("kept");
    expect(self.__RSC_CHUNKS__).toEqual([
      [1, "one"],
      [1, "two"],
      [1, "three"],
    ]);
  });

  test("hands a late redirect to the page once it is live, which may have moved on", () => {
    const { self, moved, flush } = boot({});
    const handed: unknown[] = [];
    self.__AKAN_LATE_REDIRECT__ = (method: string, location: string) => handed.push([method, location]);

    flush(createSoftRedirectScript({ type: "redirect", location: "/login", method: "replace", status: 307 }, token));

    expect({ handed, moved }).toEqual({ handed: [["replace", "/login"]], moved: [] });
  });

  test("follows a late redirect the moment its block is flushed", () => {
    const { moved, flush } = boot({});

    flush(
      createSoftRedirectScript({ type: "redirect", location: "/login?a=1&b=2", method: "replace", status: 307 }, token),
    );
    flush(createSoftRedirectScript({ type: "redirect", location: "/next", method: "push", status: 307 }, token));

    expect(moved).toEqual(["replace /login?a=1&b=2", "assign /next"]);
  });

  test("is named in every document's policy with the flush call and the build's import map", () => {
    const importmap = { react: "/_akan/client/react-&.js" };
    const hashes = SsrInlineScripts.policyHashes(importmap);

    expect(hashes).toEqual([
      ScriptPolicy.hashOf(SsrInlineScripts.bootstrap),
      ScriptPolicy.hashOf("self.__AKAN_FLUSH__()"),
      ScriptPolicy.hashOf(SsrInlineScripts.importmapJson(importmap) ?? ""),
    ]);
    expect(SsrInlineScripts.policyHashes({})).toEqual(hashes.slice(0, 2));
    expect(ScriptPolicy.hashesOf(SsrInlineScripts.flushTag)).toEqual([hashes[1] as string]);
    expect(SsrInlineScripts.bootstrap).not.toContain("</script");
  });
});
