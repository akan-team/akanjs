import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { goneChunkKeyOf, isFailedScript } from "./goneChunk";
import { serveLateFiles } from "./lateFiles";

const chunk = { url: "http://localhost/_akan/client/page.js" };
const rows: [string, ...number[]][] = [["./chunks/part.js", 1, 2], ["./chunks/dep.js"], ["./chunks/deeper.js"]];
const files = ["part", "dep", "deeper"].map((name) => `http://localhost/_akan/client/chunks/${name}.js`);

let imports = 0;
const open = (file = "./chunks/part.js") =>
  (globalThis.__AKAN_LATE__ as NonNullable<typeof __AKAN_LATE__>)(chunk, rows, file, async () => `module ${++imports}`);
const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]')];
const answer = (type: "load" | "error", asked = links()) => {
  for (const link of asked) link.dispatchEvent(new Event(type));
};

beforeEach(() => {
  imports = 0;
  document.head.replaceChildren();
  document.createElement("link").relList.constructor.prototype.supports = () => true;
  serveLateFiles();
});
afterEach(() => {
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

  test("a file a deploy took is known as gone by the error the page is told", async () => {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("http://localhost/");
    const probe = spyOn(globalThis, "fetch").mockImplementation(
      (async () => new Response(null, { status: 404 })) as never,
    );
    const lost = open("./chunks/gone.js");
    answer("error");
    const error = await lost.catch((failure: unknown) => failure as Error);
    const key = await goneChunkKeyOf(error);
    probe.mockRestore();
    expect([isFailedScript(error), key]).toEqual([true, `import() ${(error as Error).message}`]);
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
