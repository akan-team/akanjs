import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolveAcl } from "../../../packages/cli/src/lib/acl.ts";
import { type NativePlatform, pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { bytesToBase64 } from "../../../packages/core/src/args.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import { createDesktopPrint } from "../src/desktop.ts";
import { fileJob, rawJob } from "../src/file.ts";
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
    expect(methods("ios")).toEqual({ methods: ["open", "openFile", "toPdf"], events: [] });
    expect(methods("android")).toEqual({ methods: ["open", "openFile"], events: [] });
  });

  test("an app built before PDFs could be printed still takes the pages of today", () => {
    expect(manifest.optional).toEqual(["openFile", "sendFile", "sendRaw"]);
  });

  test("a job reaches the shell with its defaults", async () => {
    const host = fakeHost(createDesktopPrint());
    await host.call("open");
    await host.call("send", { printer: "Counter", paper: { width: 80, height: 200 }, title: "Receipt" });
    await host.call("send", {});
    expect(host.shell).toEqual([
      { op: "print.open", args: { title: undefined, tag: expect.any(String), window: 1 } },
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

  test("a dialog whose call is taken back is closed by its tag, where the shell has one", async () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      const calls: { op: string; args: Record<string, unknown> }[] = [];
      const closed = Promise.withResolvers<null>();
      const controller = new AbortController();
      const ctx = {
        app: { id: "com.example.print-test", name: "Test" },
        signal: controller.signal,
        shell: (op: string, args: Record<string, unknown>) => {
          calls.push({ op, args });
          return op === "print.dismiss" ? Promise.resolve(null) : closed.promise;
        },
      } as unknown as DesktopContext;
      const { open, openFile } = createDesktopPrint({ platform }).methods;
      const shown = [open?.({}, ctx), openFile?.({ data: bytesToBase64(PDF) }, ctx)];
      controller.abort();
      const opened = calls.filter(({ op }) => op !== "print.dismiss").map(({ args }) => args.tag);
      const dismissed = calls.filter(({ op }) => op === "print.dismiss").map(({ args }) => args.tag);
      expect(new Set(opened).size).toBe(2);
      expect(dismissed).toEqual(platform === "win32" ? [] : opened);
      closed.resolve(null);
      await Promise.all(shown);
    }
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

const PDF = new TextEncoder().encode("%PDF-1.4 stand-in");
const ESC_POS = new Uint8Array([0x1b, 0x40, 0x00, 0xff, 0x1d, 0x56, 0x00]);
const PRINTERS = [
  { name: "Counter", isDefault: false },
  { name: "Office", isDefault: true },
];

/** The plugin on `platform`, with a stand-in for `lp`: nothing here may reach a printer of this computer. */
function printHost(platform: NodeJS.Platform, { lp = "/usr/bin/lp" as string | null, code = 0 } = {}) {
  const jobs: { argv: string[]; bytes: Uint8Array }[] = [];
  const run = async (argv: string[]) => {
    jobs.push({ argv: argv.slice(0, -1), bytes: readFileSync(argv.at(-1) ?? "") });
    return { code, stderr: code ? "lp: Error - scheduler not responding.\n" : "" };
  };
  const shellFiles: Uint8Array[] = [];
  const answer = (op: string, args?: Record<string, unknown>) => {
    if (typeof args?.path === "string") shellFiles.push(readFileSync(args.path));
    if (op === "print.printers") return { printers: PRINTERS };
    if (op === "print.queue") return { queue: args?.printer ? "Front_desk" : "Office_2" };
    return null;
  };
  return { ...fakeHost(createDesktopPrint({ run, lp: () => lp, platform }), answer), jobs, shellFiles };
}

describe("print plugin: a PDF and raw bytes", () => {
  test("a PDF reaches the shell as a file that is gone afterwards", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const host = printHost(platform);
      const data = bytesToBase64(PDF);
      expect(await host.call("openFile", { data })).toMatchObject({ ok: true });
      const paper = { width: 80, height: 200 };
      expect(await host.call("sendFile", { data, title: "Label", printer: "Counter", paper, copies: 2 })).toMatchObject(
        {
          ok: true,
        },
      );
      expect(host.shell).toMatchObject([
        { op: "print.openFile", args: { title: "Test" } },
        {
          op: "print.sendFile",
          args: { title: "Label", printer: "Counter", paper: { ...paper, margin: 0 }, copies: 2 },
        },
      ]);
      expect(host.shellFiles.map((bytes) => [...bytes])).toEqual([[...PDF], [...PDF]]);
      expect(host.shell.some((call) => existsSync(String(call.args?.path)))).toBe(false);
      expect(host.jobs).toEqual([]);
    }
  });

  test("Linux gives lp the PDF, for the printer, the paper and the copies of the call", async () => {
    const host = printHost("linux");
    const data = bytesToBase64(PDF);
    await host.call("sendFile", {
      data,
      title: "Label",
      printer: "Counter",
      paper: { width: 80, height: 200 },
      copies: 2,
    });
    await host.call("sendFile", { data });
    const lp = ["/usr/bin/lp", "-d"];
    expect(host.jobs.map((job) => job.argv)).toEqual([
      [...lp, "Counter", "-t", "Label", "-n", "2", "-o", "media=Custom.80x200mm"],
      [...lp, "Office", "-t", "Test", "-n", "1"],
    ]);
    expect(host.jobs.map((job) => [...job.bytes])).toEqual([[...PDF], [...PDF]]);
  });

  test("raw bytes arrive unchanged, on a Mac under the name CUPS knows", async () => {
    const data = bytesToBase64(ESC_POS);
    const sent: Record<string, unknown> = {};
    for (const platform of ["darwin", "linux"] as const) {
      const host = printHost(platform);
      await host.call("sendRaw", { data, printer: "Counter", title: "Order 7" });
      await host.call("sendRaw", { data });
      sent[platform] = host.jobs.map((job) => job.argv.slice(2));
      expect(host.jobs.map((job) => [...job.bytes])).toEqual([[...ESC_POS], [...ESC_POS]]);
    }
    expect(sent).toEqual({
      darwin: [
        ["Front_desk", "-t", "Order 7", "-o", "raw"],
        ["Office_2", "-t", "Test", "-o", "raw"],
      ],
      linux: [
        ["Counter", "-t", "Order 7", "-o", "raw"],
        ["Office", "-t", "Test", "-o", "raw"],
      ],
    });
    const windows = printHost("win32");
    await windows.call("sendRaw", { data, printer: "Counter" });
    expect(windows.shell).toMatchObject([{ op: "print.raw", args: { printer: "Counter", title: "Test" } }]);
    expect(windows.shellFiles.map((bytes) => [...bytes])).toEqual([[...ESC_POS]]);
  });

  test("without lp, without the printer or when lp fails, the call says so", async () => {
    const data = bytesToBase64(ESC_POS);
    const refused = async (host: ReturnType<typeof printHost>, args: Record<string, unknown>) => {
      const { error } = (await host.call("sendRaw", { data, ...args })) as unknown as { error: { code: string } };
      return error.code;
    };
    expect(await refused(printHost("linux", { lp: null }), {})).toBe("UNSUPPORTED");
    const unknown = printHost("linux");
    expect(await refused(unknown, { printer: "Kitchen" })).toBe("NOT_FOUND");
    expect(unknown.jobs).toEqual([]);
    expect(await refused(printHost("linux", { code: 1 }), {})).toBe("INTERNAL");
  });

  test("a file or raw bytes go to a printer only in an app whose config opens the call", async () => {
    const sent: string[] = [];
    const plugin = createDesktopPrint({
      run: async (argv) => {
        sent.push(argv.at(-1) ?? "");
        return { code: 0, stderr: "" };
      },
      lp: () => "/usr/bin/lp",
      platform: "linux",
    });
    const print = { spec: "print", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    const app = (...permissions: string[]) => {
      const dispatcher = createDispatcher(
        [plugin],
        {
          app: { id: "dev.test", name: "Test", version: "1.0.0" },
          appDataDir: "/nonexistent",
          emit: () => {},
          registerFile: () => ({ url: "", mime: "", size: 0 }),
          shell: async (op) => (op === "print.send" ? sent.push(op) : { printers: PRINTERS }),
        },
        { acl: resolveAcl([{ identifier: "app", permissions: ["print:default", ...permissions] }], [print], "linux") },
      );
      return async (method: string, args: Record<string, unknown> = {}) => {
        const answer = await dispatcher.handle(JSON.stringify({ v: 1, id: 1, plugin: "print", method, args }));
        return answer.ok ? "sent" : `${answer.error.code}: ${answer.error.message}`;
      };
    };
    const data = bytesToBase64(PDF);
    const plain = app();
    for (const method of ["sendFile", "sendRaw"])
      expect(await plain(method, { data })).toBe(
        `NOT_ALLOWED: print.${method}() is not allowed by the app's capabilities: native.desktop.print.${method}: true in akan.config.ts allows it`,
      );
    expect(sent).toEqual([]);
    expect(await plain("send")).toBe("sent");
    expect(sent).toEqual(["print.send"]);
    expect(await app("print:allow-sendFile")("sendFile", { data })).toBe("sent");
    expect(await app("print:allow-sendRaw")("sendRaw", { data })).toBe("sent");
    expect(sent).toHaveLength(3);
  });

  test("a job without bytes or with margins for a PDF never leaves", async () => {
    const host = printHost("linux");
    const data = bytesToBase64(PDF);
    const invalid = { ok: false, error: { code: "INVALID_ARGS" } };
    for (const args of [{}, { data: "" }, { data: "not base64!" }, { data: [1] }]) {
      expect(await host.call("sendRaw", args)).toMatchObject(invalid);
      expect(await host.call("openFile", args)).toMatchObject(invalid);
    }
    expect(await host.call("sendFile", { data, paper: { width: 80, height: 200, margin: 3 } })).toMatchObject(invalid);
    expect([host.jobs, host.shell]).toEqual([[], []]);
  });

  test("the page hands over the bytes of whatever holds the PDF, and nothing that is not one", async () => {
    const data = bytesToBase64(PDF);
    expect(await fileJob({ file: PDF, title: "Label", copies: 2 })).toEqual({ data, title: "Label", copies: 2 });
    expect(await fileJob({ file: new Blob([PDF]) })).toEqual({ data });
    const late = new Uint8Array([...new TextEncoder().encode("\r\n"), ...PDF]);
    expect(await fileJob({ file: late })).toEqual({ data: bytesToBase64(late) });
    expect(rawJob({ data: ESC_POS, printer: "Counter" })).toEqual({ data: bytesToBase64(ESC_POS), printer: "Counter" });
    const refused = [
      fileJob({ file: ESC_POS }),
      fileJob({ file: null as never }),
      fileJob({ file: "invoice.pdf" as never }),
      fileJob({ file: PDF, element: "#receipt" }),
      Promise.try(() => rawJob({ data: new Uint8Array() })),
      Promise.try(() => rawJob({ data: "^XA^XZ" as never })),
    ];
    for (const job of refused) expect(isAkanNativeError(await rejection(job), "INVALID_ARGS")).toBe(true);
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
