import "../../test/registerDom";
import { beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { DraftStore } from "../../store/draftStore";
import type { DraftState } from "../../store/state";
import { itemFixtureOf, setTestEnv } from "../testHelpers.fixture";

const refName = "agedItem";
const id = "6ad7bb63f23a4492fe89850a";
interface Row {
  id: string;
  title: string;
  memo: string | null;
  updatedAt: ReturnType<typeof dayjs>;
}
interface Actions {
  editAgedItem: (id: string, option: { draftScope: string }) => Promise<void>;
  setTitleOnAgedItem: (title: string) => void;
  setMemoOnAgedItem: (memo: string) => void;
}
let st: typeof import("akanjs/store").st;
let StoreRegistry: typeof import("../../store/storeRegistry").StoreRegistry;
let makeStore: () => void;
let updatedAt = dayjs("2026-12-01");
const read = mock();
const rowOf = (of: string): Row => ({ id: of, title: "Server", memo: null, updatedAt });

beforeAll(async () => {
  setTestEnv("ageddraft");
  const { Full, storeMaker } = await itemFixtureOf(refName, (field) => ({ memo: field(String).optional() }));
  read.mockImplementation(async (of: string) => new Full(rowOf(of) as never));
  makeStore = storeMaker({ root: "agedDraftRoot", calls: { agedItem: read } });
  ({ st } = await import("akanjs/store"));
  ({ StoreRegistry } = await import("../../store/storeRegistry"));
});
beforeEach(() => {
  localStorage.clear();
  updatedAt = dayjs("2026-12-01");
  makeStore();
});

const act = () => st.do as unknown as Actions;
const open = async (of = id) => {
  await act().editAgedItem(of, { draftScope: DraftStore.editScope(of) });
  await Bun.sleep(5);
};
const written = async (type: () => void) => {
  type();
  StoreRegistry.instance.flushDrafts();
  await Bun.sleep(5);
};
const key = () => DraftStore.keyOf(refName, DraftStore.editScope(id));
/** A draft typed `days` ago is on offer, as its record was changed on the server since. */
const offerOf = async (days: number) => {
  await open();
  await written(() => act().setTitleOnAgedItem("Older words"));
  const record = JSON.parse(localStorage.getItem(key()) ?? "{}") as { savedAt: string };
  const savedAt = dayjs()
    .subtract(days * 24, "hour")
    .toISOString();
  localStorage.setItem(key(), JSON.stringify({ ...record, savedAt }));
  updatedAt = dayjs("2026-12-20");
  makeStore();
  await open();
};
const draft = () => (st.get() as unknown as { agedItemFormDraft: DraftState | null }).agedItemFormDraft;

test("words typed just now beside a draft of three days ago are not told to be three days old", async () => {
  await offerOf(3);
  await written(() => act().setMemoOnAgedItem("Typed just now"));
  makeStore();
  await open();
  const savedAt = draft()?.pending?.savedAt ?? draft()?.appliedAt;
  expect(dayjs().diff(savedAt, "minute")).toBe(0);
});

test("words typed just now beside a draft of almost seven days are still kept tomorrow", async () => {
  await offerOf(6.9);
  await written(() => act().setMemoOnAgedItem("Typed just now"));
  const now = Date.now;
  Date.now = () => now() + 24 * 60 * 60 * 1000;
  try {
    await DraftStore.sweep();
  } finally {
    Date.now = now;
  }
  expect(localStorage.getItem(key()) ?? "").toContain("Typed just now");
});
