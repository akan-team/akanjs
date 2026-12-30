import "../../test/registerDom";
import { beforeAll, expect, mock, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { DraftStore } from "../../store/draftStore";
import { itemFixtureOf, setTestEnv } from "../testHelpers.fixture";

const refName = "leftItem";
const id = "6ad7bb63f23a4492fe89850a";
const otherId = "6ad7bb63f23a4492fe89850b";
interface Row {
  id: string;
  title: string;
  memo: string | null;
  updatedAt: ReturnType<typeof dayjs>;
}
interface Actions {
  editLeftItem: (id: string, option: { draftScope: string }) => Promise<void>;
  setTitleOnLeftItem: (title: string) => void;
  setMemoOnLeftItem: (memo: string) => void;
  submitLeftItem: () => Promise<void>;
}
let st: typeof import("akanjs/store").st;
let StoreRegistry: typeof import("../../store/storeRegistry").StoreRegistry;
let makeStore: () => void;
let savedRow: () => unknown;
let updatedAt = dayjs("2026-12-01");
const read = mock();
const update = mock();
const rowOf = (of: string): Row => ({ id: of, title: "Server", memo: null, updatedAt });

beforeAll(async () => {
  setTestEnv("leftsave");
  const { Full, storeMaker } = await itemFixtureOf(refName, (field) => ({ memo: field(String).optional() }));
  read.mockImplementation(async (of: string) => new Full(rowOf(of) as never));
  makeStore = storeMaker({ root: "leftSaveRoot", calls: { leftItem: read, updateLeftItem: update } });
  ({ st } = await import("akanjs/store"));
  ({ StoreRegistry } = await import("../../store/storeRegistry"));
  savedRow = () => new Full({ ...rowOf(id), memo: "Typed and saved" } as never);
  makeStore();
});

const act = () => st.do as unknown as Actions;
const open = async (of = id) => {
  await act().editLeftItem(of, { draftScope: DraftStore.editScope(of) });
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
  await written(() => act().setTitleOnLeftItem("Older words"));
  const record = JSON.parse(localStorage.getItem(key()) ?? "{}") as { savedAt: string };
  const savedAt = dayjs()
    .subtract(days * 24, "hour")
    .toISOString();
  localStorage.setItem(key(), JSON.stringify({ ...record, savedAt }));
  updatedAt = dayjs("2026-12-20");
  makeStore();
  await open();
};

test("a save made with an older draft on offer leaves no draft, also when another form was opened before its answer", async () => {
  await offerOf(3);
  await written(() => act().setMemoOnLeftItem("Typed and saved"));
  const answer = Promise.withResolvers<unknown>();
  update.mockImplementation(() => answer.promise);
  const saving = act().submitLeftItem();
  await Bun.sleep(5);
  await open(otherId);
  answer.resolve(savedRow());
  await saving;
  expect(localStorage.getItem(key())).toBeNull();
});
