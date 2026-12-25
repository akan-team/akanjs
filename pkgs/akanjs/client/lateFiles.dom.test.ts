import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { goneChunkKeyOf, isFailedScript } from "./goneChunk";
import { serveLateFiles } from "./lateFiles";

const chunk = { url: "http://localhost/_akan/client/page.js" };
const rows: [string, ...number[]][] = [["./chunks/part.js", 1, 2], ["./chunks/dep.js"], ["./chunks/deeper.js"]];
const files = ["part", "dep", "deeper"].map((name) => `http://localhost/_akan/client/chunks/${name}.js`);

let imports = 0;
let served: () => Response;
let fetched: string[] = [];
const open = (file = "./chunks/part.js") =>
  (globalThis.__AKAN_LATE__ as NonNullable<typeof __AKAN_LATE__>)(chunk, rows, file, async () => `module ${++imports}`);
const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]')];
const answer = (type: "load" | "error", asked = links()) => {
  for (const link of asked) link.dispatchEvent(new Event(type));
};

beforeEach(() => {
  imports = 0;
  fetched = [];
  served = () => new Response(null, { status: 503 });
  spyOn(globalThis, "fetch").mockImplementation((async (href: string) => {
    fetched.push(href);
    return served();
  }) as never);
  document.head.replaceChildren();
  document.createElement("link").relList.constructor.prototype.supports = () => true;
  serveLateFiles();
});
afterEach(() => {
  mock.restore();
  globalThis.__AKAN_LATE__ = undefined;
  Reflect.deleteProperty(globalThis, "__AKAN_NATIVE__");
});

describe("a late import", () => {
  test("asks for every file it needs at once, and runs when all are there", async () => {
    const opened = open();
    expect(links().map(({ href }) => href)).toEqual(files);
    answer("load", links().slice(0, 2));
    await Bun.sleep(1);
    expect(imports).toBe(0);

    answer("load");
    expect(await opened).toBe("module 1");
    expect(await open()).toBe("module 2");
    expect(links()).toHaveLength(3);
  });

  test("asks for a file named by the importmap at the address it stands for", async () => {
    const resolve = (name: string) => `http://localhost/_akan/client/${name}-1.js`;
    const opened = __AKAN_LATE__?.(
      { ...chunk, resolve },
      [["./chunks/named.js", 1], ["react"]],
      "./chunks/named.js",
      async () => "in",
    );
    expect(links().map(({ href }) => href)).toEqual([
      "http://localhost/_akan/client/chunks/named.js",
      resolve("react"),
    ]);
    answer("load");
    expect(await opened).toBe("in");
  });

  test("a lost file never reaches the import, is named, and is asked for again by the next one", async () => {
    const meta = Object.assign(document.createElement("meta"), { nonce: "n1" });
    meta.setAttribute("property", "csp-nonce");
    document.head.append(meta);
    const lost = open("./chunks/lost.js");
    const [link] = links();
    expect(link.nonce).toBe("n1");
    answer("error");
    const error = await lost.catch((failure: unknown) => failure as Error);
    expect(AkanError.is(error, "scriptNotLoaded") && error.message).toBe(
      "Failed to fetch dynamically imported module: http://localhost/_akan/client/chunks/lost.js",
    );
    expect([imports, links().length]).toEqual([0, 0]);

    const again = open("./chunks/lost.js");
    expect(links()).toHaveLength(1);
    expect(links()[0]).not.toBe(link);
    answer("load");
    expect(await again).toBe("module 1");
  });

  test("a name the page knows no file for is left to the import", async () => {
    const resolve = (name: string) => {
      throw new TypeError(`Failed to resolve module specifier '${name}'`);
    };
    const opened = (globalThis.__AKAN_LATE__ as NonNullable<typeof __AKAN_LATE__>)(
      { ...chunk, resolve },
      [["./chunks/shows-code.js", 1], ["zod"]],
      "./chunks/shows-code.js",
      async () => `module ${++imports}`,
    );
    expect(links().map(({ href }) => href)).toEqual(["http://localhost/_akan/client/chunks/shows-code.js"]);
    answer("load");
    expect(await opened).toBe("module 1");
  });

  test("a file whose link alone failed is fetched and opened, and one the server answers with a page is lost", async () => {
    const answerAs = (type: string) => () => new Response("whole", { headers: { "content-type": type } });
    served = answerAs("text/javascript; charset=utf-8");
    const refused = open("./chunks/refused.js");
    answer("error");
    expect(await refused).toBe("module 1");
    expect(await open("./chunks/refused.js")).toBe("module 2");
    expect(fetched).toEqual(["http://localhost/_akan/client/chunks/refused.js"]);

    served = answerAs("text/html");
    const page = open("./chunks/page.js");
    answer("error");
    const error = await page.catch((failure: unknown) => failure);
    expect([AkanError.is(error, "scriptNotLoaded"), imports]).toEqual([true, 2]);
  });

  test("a file a deploy took is known as gone by the error the page is told", async () => {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("http://localhost/");
    served = () => new Response(null, { status: 404 });
    const lost = open("./chunks/gone.js");
    answer("error");
    const error = await lost.catch((failure: unknown) => failure as Error);
    expect(isFailedScript(error)).toBe(true);
    expect(await goneChunkKeyOf(error)).toBe(`import() ${(error as Error).message}`);
  });

  test("asks for nothing where a link cannot tell, and in a shell, whose files lie beside its page", async () => {
    document.createElement("link").relList.constructor.prototype.supports = () => false;
    expect(await open("./chunks/old.js")).toBe("module 1");

    document.createElement("link").relList.constructor.prototype.supports = () => true;
    Object.assign(globalThis, { __AKAN_NATIVE__: { platform: "ios" } });
    expect(await open("./chunks/shell.js")).toBe("module 2");
    expect(links()).toEqual([]);
  });
});
