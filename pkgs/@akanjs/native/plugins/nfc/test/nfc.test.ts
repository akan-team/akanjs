import { afterEach, describe, expect, test } from "bun:test";
import { bytesToBase64 } from "../../../packages/core/src/args.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { nfc, type RawRecord, type WritableRecord } from "../src/index.ts";
import { fromRaw } from "../src/ndef.ts";
import { reasonOf, ScriptedBrowser, ScriptedPhone, ScriptedTag, type ScriptedTagOptions } from "./scriptedTag.ts";

const SHELF: WritableRecord[] = [{ type: "url", url: "https://example.com/shelf/12" }];
const ALL: WritableRecord[] = [
  { type: "url", url: "https://example.com/선반/12" },
  { type: "text", text: "선반 12 🍞", language: "ko" },
  { type: "mime", mime: "application/json", data: new TextEncoder().encode('{"shelf":12}') },
];
const base64 = (...parts: (string | number)[]) =>
  bytesToBase64(
    new Uint8Array(parts.flatMap((part) => (typeof part === "number" ? [part] : [...new TextEncoder().encode(part)]))),
  );
const known = (type: string, ...payload: (string | number)[]): RawRecord => ({
  format: 1,
  type: base64(type),
  payload: base64(...payload),
});

let host: MockHost;
const page = globalThis as { NDEFReader?: unknown };
const app = () => {
  const phone = new ScriptedPhone();
  host = phone.install("ios");
  return phone;
};
const browser = () => {
  const chrome = new ScriptedBrowser();
  host = installMockHost({ platform: "web" });
  page.NDEFReader = chrome.NDEFReader;
  return chrome;
};
const settled = async () => {
  for (let turn = 0; turn < 40; turn++) await Promise.resolve();
};
const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (!isAkanNativeError(error)) return error;
  const reason = reasonOf(error);
  return reason ? `${error.code} ${reason}` : error.code;
};

afterEach(() => {
  host.uninstall();
  delete page.NDEFReader;
});

for (const [world, start] of [
  ["an app", app],
  ["a browser", browser],
] as const) {
  const write = async (records: WritableRecord[], options?: ScriptedTagOptions) => {
    const reader = start();
    const tag = new ScriptedTag(options);
    const written = failure(nfc.writeTag({ records }));
    await settled();
    reader.hold(tag);
    return { reader, tag, written };
  };

  describe(`a tag in ${world}`, () => {
    test("what was written is read again", async () => {
      const { reader, tag, written } = await write(ALL);
      expect(await written).toBeNull();
      const reading = nfc.readTag({ message: "Hold the phone to the shelf" });
      await settled();
      reader.hold(tag);
      expect(await reading).toEqual({ records: ALL });
    });

    test("a tag that was never written has no records", async () => {
      const reader = start();
      const reading = nfc.readTag();
      await settled();
      reader.hold(new ScriptedTag());
      expect(await reading).toEqual({ records: [] });
    });

    test("a card without NDEF, and damaged data", async () => {
      for (const options of [{ form: "none" }, { isDamaged: true }] as const) {
        const reader = start();
        const reading = failure(nfc.readTag());
        await settled();
        reader.hold(new ScriptedTag(options));
        expect(await reading).toBe("NOT_FOUND notNdef");
        host.uninstall();
      }
      expect(await (await write(SHELF, { form: "none" })).written).toBe("NOT_FOUND notNdef");
    });

    test("a tag that moves away in the middle of a write is written when it comes back", async () => {
      const { reader, tag, written } = await write(SHELF, { writes: ["leaves", "leaves"] });
      await settled();
      expect(tag.records).toEqual([]);
      reader.hold(tag);
      await settled();
      reader.hold(tag);
      expect(await written).toBeNull();
      expect([tag.begun, fromRaw(tag.records)]).toEqual([3, SHELF]);
    });

    test("a tag that refuses is tried three times and keeps what it holds", async () => {
      const records = [known("T", 2, "en", "locked")];
      const { tag, written } = await write(SHELF, { records, writes: ["refuses", "refuses", "refuses"] });
      expect(await written).toBe("NOT_FOUND readOnly");
      expect([tag.begun, tag.records]).toEqual([3, records]);
    });

    test("a read-only tag, and one that is too small, are not begun", async () => {
      const locked = await write(SHELF, { form: "readOnly" });
      expect(await locked.written).toBe("NOT_FOUND readOnly");
      const small = await write(ALL, { capacity: 48 });
      //? Chrome tells the two apart from nothing else that goes wrong with a write.
      expect(await small.written).toBe(world === "an app" ? "NOT_FOUND tooSmall" : "NOT_FOUND readOnly");
      expect([locked.tag.begun, small.tag.begun]).toEqual([0, 0]);
    });

    test("two at once: the second is refused, and the first goes on", async () => {
      const reader = start();
      const first = nfc.readTag();
      await settled();
      expect(await failure(nfc.readTag())).toBe("CANCELLED");
      expect(await failure(nfc.writeTag({ records: SHELF }))).toBe("CANCELLED");
      reader.hold(new ScriptedTag({ records: [known("T", 2, "en", "bread")] }));
      expect((await first).records).toEqual([{ type: "text", text: "bread", language: "en" }]);
    });

    test("a page that gives up frees the reader for the next call", async () => {
      const reader = start();
      const leaving = new AbortController();
      const first = failure(nfc.readTag({}, { signal: leaving.signal }));
      await settled();
      leaving.abort();
      const second = nfc.readTag();
      expect(await first).toBe("CANCELLED");
      await settled();
      reader.hold(new ScriptedTag());
      expect(await second).toEqual({ records: [] });
    });
  });
}

describe("an app", () => {
  test("the person closes the sheet, or holds nothing to it", async () => {
    const phone = app();
    const closed = failure(nfc.readTag());
    await settled();
    phone.closeSheet();
    expect(await closed).toBe("CANCELLED");
    const late = failure(nfc.readTag());
    await settled();
    phone.waitOut();
    expect(await late).toBe("TIMEOUT");
    expect(phone.isReading).toBe(false);
  });

  test("closed after a write broke off: the page is told that the tag may hold nothing", async () => {
    const phone = app();
    const written = failure(nfc.writeTag({ records: SHELF }));
    await settled();
    phone.hold(new ScriptedTag({ writes: ["leaves"] }));
    phone.closeSheet();
    expect(await written).toBe("CANCELLED unfinished");
  });

  test("several tags at once: it waits until there is one", async () => {
    const phone = app();
    const reading = nfc.readTag();
    await settled();
    phone.hold(new ScriptedTag(), new ScriptedTag());
    expect(phone.isReading).toBe(true);
    phone.hold(new ScriptedTag({ records: [known("U", 4, "example.com")] }));
    expect((await reading).records).toEqual([{ type: "url", url: "https://example.com" }]);
  });

  test("the manifest names what the page calls", () => {
    app();
    expect(manifest.methods.filter((method) => !nfc.methods.includes(method as never))).toEqual([]);
    expect(manifest.methods).toHaveLength(nfc.methods.length);
  });
});

describe("a browser", () => {
  test("only Chrome on Android has a reader, and a desktop app none", async () => {
    host = installMockHost({ platform: "web" });
    expect([nfc.isSupported("readTag"), nfc.isSupported("writeTag")]).toEqual([false, false]);
    expect(await nfc.getState()).toEqual({ state: "unsupported" });
    expect(await failure(nfc.readTag())).toBe("UNSUPPORTED");
    browser();
    expect([nfc.isSupported("readTag"), nfc.isSupported("writeTag")]).toEqual([true, true]);
    expect(await nfc.getState()).toEqual({ state: "on" });
    host = installMockHost({ platform: "macos" });
    expect(nfc.isSupported("readTag")).toBe(false);
  });

  test("NFC off, and a person who says no", async () => {
    const chrome = browser();
    chrome.isOff = true;
    expect(await failure(nfc.readTag())).toBe("NOT_FOUND off");
    chrome.isDenied = true;
    expect(await failure(nfc.writeTag({ records: SHELF }))).toBe("PERMISSION_DENIED");
    expect(chrome.readers.size).toBe(0);
  });

  test("the reader is free again after each call", async () => {
    const chrome = browser();
    const reading = nfc.readTag();
    await settled();
    expect(chrome.readers.size).toBe(1);
    chrome.hold(new ScriptedTag({ records: [known("Sp", 1, 2)] }));
    expect((await reading).records).toEqual([{ type: "other", name: "Sp", data: new Uint8Array([1, 2]) }]);
    expect(chrome.readers.size).toBe(0);
  });
});

describe("records", () => {
  test("on the tag as the NFC Forum writes them", async () => {
    const phone = app();
    const tag = new ScriptedTag({ capacity: 888 });
    const written = nfc.writeTag({
      records: [
        { type: "url", url: "https://www.example.com" },
        { type: "url", url: "tel:+8221234567" },
        { type: "text", text: "Hi", language: "en" },
        { type: "mime", mime: "text/plain", data: new Uint8Array([0, 255]) },
      ],
    });
    await settled();
    phone.hold(tag);
    await written;
    expect(tag.records).toEqual([
      known("U", 2, "example.com"),
      known("U", 5, "+8221234567"),
      known("T", 2, "enHi"),
      { format: 2, type: base64("text/plain"), payload: base64(0, 255) },
    ]);
  });

  test("other writers' records are read too", () => {
    const shelf = { format: 4, type: base64("example.com:shelf"), payload: base64(7) };
    expect(
      fromRaw([
        known("T", 0x82, "en", 0xfe, 0xff, 0xac, 0x00),
        known("T", 0x82, "en", 0xff, 0xfe, 0x00, 0xac),
        known("T", 0x82, "en", 0xac, 0x00),
        { format: 3, type: base64("https://example.com/whole"), payload: "" },
        shelf,
        { format: 0, type: "", payload: "" },
      ]),
    ).toEqual([
      ...Array.from({ length: 3 }, () => ({ type: "text" as const, text: "가", language: "en" })),
      { type: "url", url: "https://example.com/whole" },
      { type: "other", name: "example.com:shelf", data: new Uint8Array([7]) },
    ]);
  });

  test("a length that lies, a start nobody defined and no payload at all are handed over as they are", () => {
    const strange = [known("T", 0x3f, "en"), known("U", 36, "x"), known("U"), known("T")];
    expect(fromRaw(strange).map(({ type }) => type)).toEqual(["other", "other", "other", "other"]);
  });

  test("whatever bytes a stranger wrote: nothing is thrown, and nothing grows", () => {
    let seed = 1;
    const next = () => (seed = (seed * 48271) % 0x7fffffff);
    for (let turn = 0; turn < 5000; turn++) {
      const payload = Array.from({ length: next() % 40 }, () => next() % 256);
      const type = ["U", "T", "Sp", "text/plain", ""][next() % 5] ?? "";
      const [record] = fromRaw([{ format: next() % 8, type: base64(type), payload: base64(...payload) }]);
      const size = JSON.stringify(record ?? "").length;
      expect(size).toBeLessThan(payload.length * 12 + 80);
    }
  });

  test("what no tag takes is refused before anybody reaches for a tag", async () => {
    const phone = app();
    const wrong = [
      [],
      [{ type: "url", url: "/shelf/12" }],
      [{ type: "text", text: "x", language: "" }],
      [{ type: "mime", mime: "json", data: new Uint8Array() }],
      [{ type: "mime", mime: `text/${"x".repeat(255)}`, data: new Uint8Array() }],
      [{ type: "other", name: "x", data: new Uint8Array() }],
    ] as WritableRecord[][];
    for (const records of wrong) expect(await failure(nfc.writeTag({ records }))).toBe("INVALID_ARGS");
    expect(phone.isReading).toBe(false);
  });
});
