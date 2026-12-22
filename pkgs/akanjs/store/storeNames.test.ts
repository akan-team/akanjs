import { expect, test } from "bun:test";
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
