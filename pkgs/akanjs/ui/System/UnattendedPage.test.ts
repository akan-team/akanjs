import "../../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { registerClientRuntime } from "akanjs/client";
import type { SerializedSignal } from "akanjs/signal";
import { csrLocation } from "../../client/csrLocation";
import type { PageNotices } from "../../client/pageNotices";
import { FetchClient } from "../../fetch/client/fetchClient";
import { createSoftRedirectScript } from "../../server/shared/ssrInlineScripts";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { typedFields } from "./typedFields";

useFakeClock();

const minute = 60_000;
const own = 1_000;
const later = 2_000;
const earlier = 500;
const shell = globalThis as { __AKAN_SHELL_MIRROR__?: unknown };
const heard = new Map<string, () => void>();
const ws = {
  on: (event: string, listener: () => void) => void heard.set(event, listener),
  off: (event: string) => void heard.delete(event),
};
const documentOf = (builtAt?: number) =>
  new Response(`<head><script type="application/json">{"drawnAt":9,"builtAt":${builtAt}}</script>`);

let giveNotices: typeof import("./PageNotices").giveNotices;
let answer: (look: number) => Response = () => documentOf(later);
let openedAt = 0;
const looks: number[] = [];
const asked: string[] = [];
const network = spyOn(globalThis, "fetch");
const random = spyOn(Math, "random");
const reload = spyOn(csrLocation, "reload");
const minutes = async (count: number) => {
  for (let passed = 0; passed < count * 60; passed++) await pass(1_000);
};
const open = async (notices: PageNotices = { unattended: true }) => {
  giveNotices(typedFields, notices);
  for (let turn = 0; notices.unattended && !heard.has("connect") && turn < 1_000; turn++) await pass(0);
};
const comeBack = () => {
  heard.get("disconnect")?.();
  heard.get("connect")?.();
};
const put = (html: string) => {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
};

beforeAll(async () => {
  spyOn(performance, "now").mockImplementation(() => Date.now() - openedAt);
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en" }), fetch: { ws }, msg: {} } as never);
  ({ giveNotices } = await import("./PageNotices"));
  //? The clock here does not wait for a file that is read from the disk for the first time.
  await import("./UnattendedPage");
});
beforeEach(() => {
  globalThis.__AKAN_BUILT_AT__ = own;
  openedAt = Date.now() - 10 * minute;
  looks.length = 0;
  answer = () => documentOf(later);
  random.mockReturnValue(0.5);
  reload.mockReset();
  reload.mockImplementation(() => undefined);
  network.mockImplementation((async (address: URL) => {
    looks.push(Date.now() - openedAt);
    asked.push(address.href);
    return answer(looks.length);
  }) as unknown as typeof fetch);
});
afterEach(() => {
  giveNotices(typedFields);
  document.body.innerHTML = "";
  Reflect.deleteProperty(shell, "__AKAN_SHELL_MIRROR__");
  Reflect.deleteProperty(document, "fullscreenElement");
});
afterAll(() => {
  for (const spy of [network, random, reload]) spy.mockRestore();
  globalThis.__AKAN_BUILT_AT__ = undefined;
});

describe("a page nobody uses", () => {
  test("takes another build once its socket is back and three looks in a row have named it", async () => {
    await open();
    comeBack();
    await minutes(2);
    expect(reload).not.toHaveBeenCalled();
    await minutes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(looks).toHaveLength(3);
  });

  test("asks nothing without the choice, nor as its socket opens for the first time, nor where no build serves", async () => {
    await open({});
    comeBack();
    await minutes(10);
    await open();
    heard.get("connect")?.();
    await minutes(10);
    globalThis.__AKAN_BUILT_AT__ = undefined;
    comeBack();
    await minutes(10);
    expect(looks).toEqual([]);
  });

  test("waits a random part of a minute first", async () => {
    random.mockReturnValue(0.9);
    await open();
    comeBack();
    await pass(53_000);
    expect(looks).toEqual([]);
    await pass(2_000);
    expect(looks).toHaveLength(1);
  });

  test("takes an earlier build as well, and one of a page that the browser draws", async () => {
    answer = () => documentOf(earlier);
    await open();
    comeBack();
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(asked.at(-1)).not.toContain("csr");
    globalThis.__AKAN_BUILT_AT__ = undefined;
    put(`<base data-akan-built-at="${own}" href="/">`);
    answer = () => new Response(`<base data-akan-built-at="${earlier}" href="/">`);
    comeBack();
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(asked.at(-1)).toContain("?csr=true");
  });

  test("stays while former and new servers answer in turn, and goes once the new ones are alone", async () => {
    answer = (look) => documentOf(look % 2 || look > 6 ? later : own);
    await open();
    comeBack();
    await minutes(8);
    expect(reload).not.toHaveBeenCalled();
    await minutes(6);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("counts on while its socket drops again and again", async () => {
    await open();
    comeBack();
    for (let drop = 0; drop < 3; drop++) {
      await minutes(1);
      comeBack();
    }
    expect(reload).toHaveBeenCalledTimes(1);
    expect(looks).toHaveLength(3);
    reload.mockClear();
    comeBack();
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("whose own file came late looks for a build it may have missed", async () => {
    const { UnattendedPage } = await import("./UnattendedPage");
    const page = new UnattendedPage(() => false, true);
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(1);
    page.leave();
  });

  test("looks again where an answer never came", async () => {
    const unanswered = (_: URL, { signal }: RequestInit) =>
      new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason as Error)));
    network.mockImplementationOnce(unanswered as unknown as typeof fetch);
    await open();
    comeBack();
    await minutes(6);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["the same build", () => documentOf(own)],
    ["a build that does not start", () => new Response(documentOf(later).body, { status: 500 })],
    ["a sign-in", () => Object.defineProperty(documentOf(later), "redirected", { value: true })],
    [
      "a sign-in that the page names after its first bytes",
      () => {
        const redirect = { type: "redirect", location: "/login", method: "replace", status: 307 } as const;
        return new Response(`{"builtAt":${later}}</script>${createSoftRedirectScript(redirect, "token")}`);
      },
    ],
    ["a document that names none", () => new Response("<html></html>")],
    [
      "no line",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("stays for %s, and looks ever more seldom until it stops", async (_, answered) => {
    answer = answered;
    await open();
    comeBack();
    await minutes(200);
    expect(reload).not.toHaveBeenCalled();
    expect(looks).toHaveLength(7);
  });
});

describe("a page somebody uses", () => {
  const film = (state: Partial<HTMLMediaElement>) => {
    const video = put("<video></video>");
    for (const [name, value] of Object.entries({ paused: false, ended: false, loop: false, ...state }))
      Object.defineProperty(video, name, { value, configurable: true });
    return video;
  };
  const release = () => {
    document.body.innerHTML = "";
  };
  const held = (html: string) => () => {
    put(html);
    return release;
  };

  test.each<[string, () => () => void]>([
    [
      "a text that was typed",
      () => {
        const field = put("<input>") as HTMLInputElement;
        field.value = "Weekend";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        return release;
      },
    ],
    [
      "a form with changes",
      () => {
        shell.__AKAN_SHELL_MIRROR__ = { hasChangedForm: () => true };
        return () => Reflect.deleteProperty(shell, "__AKAN_SHELL_MIRROR__");
      },
    ],
    ["an open dialog", held(`<div role="dialog" aria-modal="true"></div>`)],
    ["a button that is busy", held(`<button aria-busy="true"></button>`)],
    ["an answer of the assistant", held(`<div role="log" aria-busy="true"></div>`)],
    [
      "a playing film",
      () => {
        film({});
        return release;
      },
    ],
    [
      "a full screen",
      () => {
        Object.defineProperty(document, "fullscreenElement", { value: document.body, configurable: true });
        return () => Reflect.deleteProperty(document, "fullscreenElement");
      },
    ],
    [
      "a write under way, also one that fails",
      () => {
        const ended = globalThis.__AKAN_WRITE_SENT__?.(new Map());
        return () => ended?.(false);
      },
    ],
  ])("keeps it for %s, without a request, and goes after it", async (_, hold) => {
    await open();
    const end = hold();
    comeBack();
    await minutes(30);
    expect(looks).toEqual([]);
    end();
    await minutes(5);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("keeps it for an upload of files, and goes after it", async () => {
    let request: XMLHttpRequest | undefined;
    const sent = spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
      request = this;
    });
    const addFiles = { type: "mutation", fileUpload: true, args: [], returns: { refName: "Any" } };
    const signal = { refName: "file", slice: {}, endpoint: { addFiles } } as unknown as SerializedSignal;
    const files = new FetchClient("https://app.example.com", {}, { file: signal }).handler;
    await open();
    const upload = files.uploadFiles?.([new File(["a"], "a.txt")], "file") as Promise<unknown>;
    upload.catch(() => undefined);
    comeBack();
    await minutes(8);
    expect(reload).not.toHaveBeenCalled();
    request?.onerror?.(new ProgressEvent("error"));
    await minutes(4);
    expect(reload).toHaveBeenCalledTimes(1);
    sent.mockRestore();
  });

  test("does not wait for a film whose file is gone, which WebKit goes on calling unpaused", async () => {
    film({ error: { code: 4 } as MediaError });
    await open();
    comeBack();
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("keeps it for five minutes after the last touch, and for the first five of its life", async () => {
    openedAt = Date.now();
    await open();
    comeBack();
    await minutes(4);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await minutes(4);
    expect(looks).toEqual([]);
    await minutes(5);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("touched between two looks, it stays until it was left alone again", async () => {
    answer = (look) => {
      if (look === 3) document.body.dispatchEvent(new Event("keydown", { bubbles: true }));
      return documentOf(later);
    };
    await open();
    comeBack();
    await minutes(7);
    expect(reload).not.toHaveBeenCalled();
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("goes between two films of a playlist, and under one that plays over and over", async () => {
    const video = film({});
    await open();
    comeBack();
    await minutes(3);
    for (let ended = 0; ended < 3; ended++) {
      Object.defineProperty(video, "ended", { value: true, configurable: true });
      video.dispatchEvent(new Event("ended"));
      await pass(0);
      Object.defineProperty(video, "ended", { value: false, configurable: true });
      await minutes(2);
    }
    expect(reload).toHaveBeenCalledTimes(1);
    film({ loop: true });
    comeBack();
    await minutes(3);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
