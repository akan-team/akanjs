import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { FilterInstance } from "akanjs/document";
import type { SliceAction } from "./action";
import { store } from "./store";
import { StoreRegistry } from "./storeRegistry";

class S3FileStore extends store("s3File" as const, () => ({ picked: 1 })) {}
class EBookStore extends store("eBook" as const, () => ({ page: "a" })) {}

//? What this holds is the types: a name whose second letter is no lowercase one did not fit the registry's own bound.
test("a store may be named with a digit or a capital as its second letter, and keeps its types", () => {
  const s3File = StoreRegistry.register(S3FileStore);
  const eBook = StoreRegistry.register(EBookStore);
  class RootStore extends StoreRegistry.merge("storeNames" as const, s3File, eBook) {}
  const state = (root: RootStore): [number, string] => [root.get().picked, root.get().page];
  //@ts-expect-error -- no store declares it
  const unknown = (root: RootStore) => root.get().missing;

  const refNames: ["s3File", "eBook"] = [s3File.refName, eBook.refName];
  expect(refNames).toEqual(["s3File", "eBook"]);
  expect([state, unknown]).toHaveLength(2);
});

test("a slice's actions name the live watch a component of its own holds", () => {
  type MemoActions = SliceAction<"memo", "InTeam", object, object, [teamId: string], FilterInstance>;
  const watch = ({ watchLiveMemoInTeam }: Pick<MemoActions, "watchLiveMemoInTeam">) => {
    watchLiveMemoInTeam(["team"]);
    //@ts-expect-error -- the slice's own arguments, not any
    watchLiveMemoInTeam([1]);
    return () => watchLiveMemoInTeam(null);
  };
  const calls: unknown[] = [];

  watch({ watchLiveMemoInTeam: (args) => calls.push(args) })();

  expect(calls).toEqual([["team"], [1], null]);
});

describe("a name that two stores declare", () => {
  let warned: ReturnType<typeof spyOn<Console, "warn">>;
  const messages = () => warned.mock.calls.map(([message]) => String(message));
  beforeEach(() => {
    warned = spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    warned.mockRestore();
  });

  class ClashPostStore extends store("clashPost" as const, () => ({ tab: "all", postOnly: 1 })) {
    refresh() {}
    openPost() {}
  }
  class ClashMemoStore extends store("clashMemo" as const, () => ({ tab: "mine" })) {
    refresh() {}
  }

  test("is told once, with both stores and the one that wins", () => {
    const stores = [StoreRegistry.register(ClashPostStore), StoreRegistry.register(ClashMemoStore)] as const;
    StoreRegistry.merge("clashRoot", ...stores);
    StoreRegistry.merge("clashRootAgain", ...stores);

    expect(messages()).toEqual([
      "refresh is an action of both clashPostStore and clashMemoStore, and only clashMemoStore's is used. Stores share one set of names: rename one of the two.",
      "tab is a state of both clashPostStore and clashMemoStore, and only clashMemoStore's is used. Stores share one set of names: rename one of the two.",
    ]);
  });

  test("is no clash between a library's store and the app's that extends it", () => {
    class LibUserStore extends store("clashUser" as const, () => ({ tab: "lib" })) {
      signOut() {}
    }
    const libUser = StoreRegistry.register(LibUserStore);
    class AppUserStore extends store("clashUser" as const, () => ({ tab: "app" }), libUser) {}
    StoreRegistry.merge(
      "clashUserRoot",
      StoreRegistry.merge("clashLib", libUser),
      StoreRegistry.register(AppUserStore),
    );

    expect(messages()).toEqual([]);
  });
});
