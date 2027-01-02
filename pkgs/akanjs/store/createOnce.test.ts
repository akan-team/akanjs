import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import type { SerializedSignal } from "akanjs/signal";
import { until } from "../test/until";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("createonce");
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
const { CookiePage } = await import("../client/cookiePage.fixture");
const { registerClientRuntime } = await import("../client/clientRuntime");

const ParcelInput = via((f) => ({ title: f(String) }));
const ParcelObject = via(ParcelInput, () => ({}));
const ParcelLight = via(ParcelObject, ["title"] as const, () => ({}));
const ParcelFull = via(ParcelObject, ParcelLight, () => ({}));
const ParcelInsight = via(ParcelFull, () => ({}));
const parcelConstant = ConstantRegistry.buildModel(
  "parcel",
  ParcelInput,
  ParcelObject,
  ParcelFull,
  ParcelLight,
  ParcelInsight,
  { ParcelInput, ParcelObject, ParcelFull, ParcelLight, ParcelInsight },
);

const line = { isLost: false, isBusyFor: 0 };
let calls: unknown[][] = [];
let roots = 0;
/** A page whose `createParcel` is the generated one, or one the app declares in its place. */
const openStore = (endpoint: object = {}) => {
  const serialized = { prefix: "parcel", endpoint, slice: { "": { args: [] } } } as unknown as SerializedSignal;
  const signal = stubSignal("parcel", parcelConstant, serialized);
  Object.assign(signal.fetch, {
    serializedSignal: { parcel: serialized },
    createParcel: async (...args: unknown[]) => {
      calls.push(args);
      if (line.isLost) throw new Error("base.error.serverUnreachable");
      if (line.isBusyFor-- > 0) throw new Error("base.error.idempotencyInFlight");
      return new ParcelFull({ id: String(calls.length).padStart(24, "0"), title: "Books" });
    },
  });
  class ParcelStore extends store(signal, () => ({})) {}
  StoreRegistry.register(ParcelStore);
  const st = new StoreInstance(StoreRegistry.merge(`parcelRoot${roots++}`, ParcelStore));
  return st as unknown as {
    do: Record<string, (...args: unknown[]) => Promise<void>>;
    get: () => { parcelForm: { title: string } };
  };
};
const openPage = (endpoint?: object) => openStore(endpoint).do;
const keysSent = () => calls.map(([, policy]) => (policy as { idempotencyKey?: string } | undefined)?.idempotencyKey);
const tokenOf = (id: string) => `h.${Buffer.from(JSON.stringify({ self: { id } })).toString("base64url")}.s`;
const [annToken, benToken] = [tokenOf("ann"), tokenOf("ben")];

describe("the key a new form is saved under", () => {
  let browser: InstanceType<typeof CookiePage>;
  beforeEach(() => {
    calls = [];
    Object.assign(line, { isLost: false, isBusyFor: 0 });
    browser = new CookiePage(annToken);
    resetEnvCache();
    registerClientRuntime({ fetch: { instance: { jwt: null }, setJwt: () => undefined } });
  });
  afterEach(() => {
    browser.leave();
    resetEnvCache();
  });

  test("stays until the save is answered, and is another for a form that was edited", async () => {
    const page = openPage();
    await page.newParcel();
    await page.setTitleOnParcel("Books");
    line.isLost = true;
    for (const _ of [1, 2]) await page.submitParcel().catch(() => undefined);
    await page.setTitleOnParcel("Two books");
    await page.submitParcel().catch(() => undefined);
    line.isLost = false;
    await page.submitParcel();
    const [first, again, edited, answered] = keysSent();
    expect(first).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
    expect([again, answered]).toEqual([first, edited]);
    expect(edited).not.toBe(first);
  });

  test("comes back with the draft of a page that was closed, until that is edited", async () => {
    const draft = { draftScope: "new:parcel" };
    const openDraft = async () => {
      const page = openStore();
      await page.do.newParcel({}, draft);
      await until(() => page.get().parcelForm.title === "Books");
      return page.do;
    };
    const page = openPage();
    await page.newParcel({}, draft);
    await page.setTitleOnParcel("Books");
    line.isLost = true;
    await page.submitParcel().catch(() => undefined);
    await (await openDraft()).submitParcel().catch(() => undefined);
    const edited = await openDraft();
    await edited.setTitleOnParcel("Two books");
    await edited.submitParcel().catch(() => undefined);
    const [first, again, other] = keysSent();
    expect(first).toBeString();
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });

  test("is the same in two tabs that had the draft open before either saved it", async () => {
    const draft = { draftScope: "new:parcel" };
    const typed = openStore();
    await typed.do.newParcel({}, draft);
    await typed.do.setTitleOnParcel("Books");
    (typed as unknown as StoreInstance).flushDrafts();
    const tabs = [openStore(), openStore()];
    for (const tab of tabs) {
      await tab.do.newParcel({}, draft);
      await until(() => tab.get().parcelForm.title === "Books");
    }
    line.isLost = true;
    for (const tab of tabs) await tab.do.submitParcel().catch(() => undefined);
    const [first, second] = keysSent();
    expect(first).toBeString();
    expect(second).toBe(first);
  });

  test("comes back with an older draft that is brought back over what was typed before the sign-in", async () => {
    const draft = { draftScope: "new:parcel" };
    const page = openPage();
    await page.newParcel({}, draft);
    await page.setTitleOnParcel("Books");
    line.isLost = true;
    await page.submitParcel().catch(() => undefined);
    browser.jwt = "";
    const later = openPage();
    await later.newParcel({}, draft);
    await later.setTitleOnParcel("Letters");
    browser.jwt = annToken;
    window.dispatchEvent(new Event("akan:auth"));
    await later.submitParcel().catch(() => undefined);
    await later.restoreParcelFormDraft();
    await later.submitParcel().catch(() => undefined);
    const [first, typed, restored] = keysSent();
    expect(calls.map(([input]) => (input as { title: string }).title)).toEqual(["Books", "Letters", "Books"]);
    expect(typed).not.toBe(first);
    expect(restored).toBe(first);
  });

  test.each(["discardParcelFormDraft", "resetParcel"])(
    "does not bring back a draft that %s drops in the step that saves",
    async (drop) => {
      const page = openPage();
      await page.newParcel({}, { draftScope: "new:parcel" });
      await page.setTitleOnParcel("Books");
      line.isLost = true;
      const saving = page.submitParcel().catch(() => undefined);
      void page[drop]();
      await saving;
      expect(calls).toHaveLength(1);
      const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));
      expect(kept.filter((key) => key?.startsWith("akan.draft."))).toEqual([]);
    },
  );

  test("is sent again while the first save runs, and not by whoever signs in meanwhile", async () => {
    const page = openPage();
    await page.newParcel();
    await page.setTitleOnParcel("Books");
    line.isBusyFor = 1;
    await page.submitParcel();
    const [first, again] = keysSent();
    expect(again).toBe(first);
    line.isBusyFor = 1;
    await page.setTitleOnParcel("Two books");
    const saving = page.submitParcel();
    browser.jwt = benToken;
    await expect(saving).rejects.toThrow("base.error.idempotencyInFlight");
    expect(calls).toHaveLength(3);
  });

  test("is not sent for a visitor, nor to a create the app declares itself", async () => {
    const own = openPage({ createParcel: { type: "mutation", args: [] } });
    await own.newParcel();
    await own.setTitleOnParcel("Books");
    await own.submitParcel();
    browser.jwt = "";
    const page = openPage();
    await page.newParcel();
    await page.setTitleOnParcel("Books");
    await page.submitParcel();
    expect(calls.map((args) => args.length)).toEqual([1, 1]);
  });
});
