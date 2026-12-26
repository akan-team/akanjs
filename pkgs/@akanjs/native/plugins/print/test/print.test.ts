import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type NativePlatform, pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import { createDesktopPrint } from "../src/desktop.ts";
import { loaded, printPage, withPrintJob } from "../src/job.ts";

const MARK = "data-akan-native-print";

const rejection = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

describe("print plugin: the desktop", () => {
  test("every desktop has all of it, an iPhone the sheet and the PDF, Android its dialog", () => {
    const plugin = { spec: "print", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    const methods = (os: NativePlatform) => pluginDecls([plugin], os).print;
    for (const os of ["macos", "windows", "linux"] as const)
      expect(methods(os)).toEqual({ methods: manifest.methods, events: [] });
    expect(methods("ios")).toEqual({ methods: ["open", "toPdf"], events: [] });
    expect(methods("android")).toEqual({ methods: ["open"], events: [] });
  });

  test("a job reaches the shell with its defaults", async () => {
    const host = fakeHost(createDesktopPrint());
    await host.call("open");
    await host.call("send", { printer: "Counter", paper: { width: 80, height: 200 }, title: "Receipt" });
    await host.call("send", {});
    expect(host.shell).toEqual([
      { op: "print.open", args: { title: undefined, window: 1 } },
      {
        op: "print.send",
        args: {
          title: "Receipt",
          printer: "Counter",
          paper: { width: 80, height: 200, margin: 0 },
          copies: 1,
          window: 1,
        },
      },
      {
        op: "print.send",
        args: { title: undefined, printer: undefined, paper: undefined, copies: 1, window: 1 },
      },
    ]);
  });

  test("what cannot be printed never reaches the shell", async () => {
    const host = fakeHost(createDesktopPrint());
    const bad = [
      { copies: 0 },
      { copies: 1.5 },
      { printer: "" },
      { paper: { width: 80 } },
      { paper: { width: 80, height: 200, margin: 40 } },
      { paper: { width: 80, height: Number.POSITIVE_INFINITY } },
      { title: 3 },
    ];
    for (const options of bad)
      expect(await host.call("send", options)).toMatchObject({ ok: false, error: { code: "INVALID_ARGS" } });
    expect(host.shell).toEqual([]);
  });

  test("each PDF is a file of its own", async () => {
    const host = fakeHost(createDesktopPrint());
    await host.call("toPdf", { title: "Invoice 1042" });
    await host.call("toPdf");
    const paths = host.shell.map((call) => String(call.args?.path));
    expect(new Set(paths).size).toBe(2);
    expect(paths.every((path) => path.endsWith(".pdf"))).toBe(true);
    expect(host.shell[0]).toMatchObject({ op: "print.pdf", args: { title: "Invoice 1042" } });
  });
});

class FakeElement {
  readonly attributes = new Map<string, string>();
  constructor(
    readonly name: string,
    readonly parentElement: FakeElement | null = null,
  ) {}
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
}

class FakeSheet {
  css = "";
  replaceSync(css: string) {
    this.css = css;
  }
}

describe("print plugin: the page", () => {
  const g = globalThis as Record<string, unknown>;
  const before = Object.fromEntries(
    ["document", "Element", "CSSStyleSheet", "window", "HTMLImageElement"].map((name) => [name, g[name]]),
  );
  const html = new FakeElement("html");
  const body = new FakeElement("body", html);
  const list = new FakeElement("list", body);
  const receipt = new FakeElement("receipt", list);
  const other = new FakeElement("other", body);
  const all = [html, body, list, receipt, other];
  const marks = () =>
    Object.fromEntries(all.flatMap((el) => (el.attributes.size ? [[el.name, el.attributes.get(MARK)]] : [])));

  beforeEach(() => {
    g.Element = FakeElement;
    g.CSSStyleSheet = FakeSheet;
    g.document = {
      title: "Shop",
      adoptedStyleSheets: [],
      querySelector: (selector: string) => all.find((el) => `#${el.name}` === selector) ?? null,
      contains: (el: FakeElement) => all.includes(el),
    };
  });
  afterEach(() => {
    Object.assign(g, before);
  });

  test("only the element is on paper while its job runs, and the page is as before after it", async () => {
    let during: unknown;
    let title = "";
    const sent = await withPrintJob({ element: "#receipt", title: "Receipt 7", copies: 2 }, async (job) => {
      during = marks();
      title = document.title;
      return job;
    });
    expect(during).toEqual({ html: "around", body: "around", list: "around", receipt: "this" });
    expect(title).toBe("Receipt 7");
    expect(sent).toEqual({ title: "Receipt 7", copies: 2 });
    expect([marks(), document.title]).toEqual([{}, "Shop"]);
  });

  test("a job that fails puts the page back, and the next one waits for it", async () => {
    const order: string[] = [];
    const first = withPrintJob({ element: "#receipt" }, async () => {
      order.push("first");
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push("first ended");
      throw new Error("out of paper");
    });
    const second = withPrintJob({ element: "#other" }, async () => {
      order.push("second");
      return marks();
    });
    expect(await rejection(first)).toMatchObject({ message: "out of paper" });
    expect(await second).toEqual({ html: "around", body: "around", other: "this" });
    expect(order).toEqual(["first", "first ended", "second"]);
    expect(marks()).toEqual({});
  });

  test("an element that is not there is NOT_FOUND, and nothing prints", async () => {
    let printed = false;
    const print = async () => {
      printed = true;
    };
    const gone = new FakeElement("gone") as unknown as Element;
    expect(isAkanNativeError(await rejection(withPrintJob({ element: "#gone" }, print)), "NOT_FOUND")).toBe(true);
    expect(isAkanNativeError(await rejection(withPrintJob({ element: gone }, print)), "NOT_FOUND")).toBe(true);
    expect(isAkanNativeError(await rejection(withPrintJob({ element: 3 as never }, print)), "INVALID_ARGS")).toBe(true);
    expect(printed).toBe(false);
  });

  test("a job waits for the pictures, the ones below the screen too, and for no longer than its limit", async () => {
    class FakeImage extends EventTarget {
      loading = "lazy";
      complete = false;
      end(type: "load" | "error") {
        this.complete = true;
        this.dispatchEvent(new Event(type));
      }
    }
    g.HTMLImageElement = FakeImage;
    g.document = { fonts: { ready: Promise.resolve() } };
    const [shown, slow, broken] = [new FakeImage(), new FakeImage(), new FakeImage()];
    shown.complete = true;
    const root = { querySelectorAll: () => [shown, slow, broken] } as unknown as ParentNode;
    let ready = false;
    const waiting = loaded(root).then(() => {
      ready = true;
    });
    broken.end("error");
    await new Promise((resolve) => setImmediate(resolve));
    expect([ready, slow.loading]).toEqual([false, "eager"]);
    slow.end("load");
    await waiting;
    const never = Object.assign(new FakeImage(), { querySelectorAll: () => [] });
    await loaded(never as unknown as ParentNode, 1);
    expect([never.loading, never.complete]).toEqual(["eager", false]);
  });

  test("the browser's dialog ends with afterprint, and a print() that does nothing is refused", async () => {
    const target = new EventTarget();
    const printing = (print: () => void) => {
      g.window = Object.assign(target, { print });
      return printPage(10);
    };
    await printing(() => {
      target.dispatchEvent(new Event("beforeprint"));
      target.dispatchEvent(new Event("afterprint"));
    });
    let closed = false;
    const open = printing(() => target.dispatchEvent(new Event("beforeprint"))).then(() => {
      closed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(closed).toBe(false);
    target.dispatchEvent(new Event("afterprint"));
    await open;
    expect(isAkanNativeError(await rejection(printing(() => {})), "UNSUPPORTED")).toBe(true);
  });
});
