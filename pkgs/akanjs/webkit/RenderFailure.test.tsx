import "../test/registerDom";
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { DictionaryGroups } from "../client/dictionaryGroups";
import { pageLocale } from "../client/makePageProto";
import { RenderFailure } from "./RenderFailure";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-render-failure-"));
beforeAll(() => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

test("a failed page says so until the error's own words arrive, and then shows them", async () => {
  const fileOf = (name: string) => path.join(root, name);
  const head = `export const lang = ${JSON.stringify(pageLocale())}; export const table = ${JSON.stringify(fileOf("table.js"))};`;
  fs.writeFileSync(
    fileOf("page.js"),
    `${head} export const groups = ["base", "memo"]; export default { base: { pageLoadFailed: { t: "Could not load" }, retry: { t: "Retry" } }, memo: { t: "Memo" } };`,
  );
  fs.writeFileSync(
    fileOf("errors.js"),
    `await globalThis.__errorsGate; ${head} export const groups = ["memo#error"]; export default { memo: { error: { gone: { t: "Memo {id} is gone" } } } };`,
  );
  fs.writeFileSync(
    fileOf("table.js"),
    `export const files = ${JSON.stringify([fileOf("page.js"), fileOf("errors.js")])}; export default { base: 0, memo: 0, "memo#error": 1 };`,
  );
  let openGate = () => {};
  Object.assign(globalThis, { __errorsGate: new Promise<void>((resolve) => (openGate = resolve)) });
  DictionaryGroups.install();
  await DictionaryAsset.load(fileOf("page.js"));

  const container = document.createElement("div");
  const mounted = createRoot(container);
  const error = Object.assign(new Error("memo.error.gone"), { data: { id: "m1" } });
  await act(async () => mounted.render(<RenderFailure error={error} onRetry={() => undefined} />));
  expect(container.querySelector("p")?.textContent).toBe("Could not load");

  await act(async () => {
    openGate();
    await DictionaryGroups.pending(pageLocale(), "memo.error.gone");
  });
  expect(container.querySelector("p")?.textContent).toBe("Memo m1 is gone");
  await act(async () => mounted.unmount());
});
