import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Translator } from "akanjs/client";
import { ClientRuntimeError } from "../client/clientRuntimeError";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { DictionaryGroups } from "../client/dictionaryGroups";
import { restoreRemoteError } from "../fetch/client/remoteError";
import { SignalFailure } from "../signal/SignalFailure";
import { showActionErrorMessage } from "./actionErrorMessage";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-action-error-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
DictionaryGroups.install();

const writePart = (lang: string, table: string, group: string, dictionary: object) => {
  const file = path.join(root, `${lang}-${group}.js`);
  fs.writeFileSync(
    file,
    `export const lang = ${JSON.stringify(lang)}; export const table = ${JSON.stringify(table)};
export const groups = [${JSON.stringify(group)}]; export default ${JSON.stringify({ [group]: dictionary })};`,
  );
  return file;
};

describe("showActionErrorMessage", () => {
  test("shows an error of a module the route's files left out once its texts load, never its raw key", async () => {
    const table = path.join(root, "zb-groups.js");
    const base = writePart("zb", table, "base", { t: "Base", error: { failed: { t: "Failed" } } });
    const memo = writePart("zb", table, "memo", { error: { notFound: { t: "No memo {id}" } } });
    fs.writeFileSync(
      table,
      `export const files = ${JSON.stringify([base, memo])}; export default { base: 0, memo: 1 };`,
    );
    await DictionaryAsset.load(base);
    Translator.setActiveLocale("zb");
    const shown: string[] = [];

    showActionErrorMessage({ error: "base.error.failed" }, (content) => shown.push(content));
    expect(shown).toEqual(["Failed"]);

    showActionErrorMessage({ error: "memo.error.notFound", data: { id: "m1" } }, (content) => shown.push(content));
    expect(shown).toEqual(["Failed"]);
    await Translator.ready("zb", "memo.error.notFound");
    await Promise.resolve();
    expect(shown).toEqual(["Failed", "No memo m1"]);
  });

  test("words a failure the server hid and a guard's refusal, and leaves an app's own words alone", async () => {
    const table = path.join(root, "zc-groups.js");
    const error = { requestFailed: { t: "Try again" }, forbidden: { t: "Not allowed" } };
    const base = writePart("zc", table, "base", { t: "Base", error });
    fs.writeFileSync(table, `export const files = ${JSON.stringify([base])}; export default { base: 0 };`);
    await DictionaryAsset.load(base);
    Translator.setActiveLocale("zc");
    const shownOf = (payload: { error: string; statusCode: number }) => {
      const shown: string[] = [];
      showActionErrorMessage(restoreRemoteError(payload, payload.statusCode), (content) => shown.push(content));
      return shown;
    };

    expect(shownOf({ ...SignalFailure.generalized(new Error("db")) })).toEqual(["Try again"]);
    expect(shownOf({ error: "Bad Gateway", statusCode: 502 })).toEqual(["Try again"]);
    expect(shownOf({ error: "Access denied by guard: Admin", statusCode: 403 })).toEqual(["Not allowed"]);
    expect(shownOf({ error: "Ask the owner first", statusCode: 403 })).toEqual(["Ask the owner first"]);
  });

  test("words a script that did not load, and leaves the text of any other error as it is", async () => {
    const table = path.join(root, "zd-groups.js");
    const base = writePart("zd", table, "base", { t: "Base", loadFailed: { t: "Not loaded" } });
    fs.writeFileSync(table, `export const files = ${JSON.stringify([base])}; export default { base: 0 };`);
    await DictionaryAsset.load(base);
    Translator.setActiveLocale("zd");
    const shownOf = (error: unknown) => {
      const shown: string[] = [];
      showActionErrorMessage(error, (content) => shown.push(content));
      return shown;
    };
    const lost = "Failed to fetch dynamically imported module: http://localhost/_akan/client/chunks/say.js";

    expect(shownOf(new TypeError(lost))).toEqual(["Not loaded"]);
    expect(shownOf(new ClientRuntimeError("scriptNotLoaded", lost))).toEqual(["Not loaded"]);
    expect(shownOf(new TypeError("Importing a module script failed."))).toEqual(["Not loaded"]);
    expect(shownOf(new TypeError("rows is undefined"))).toEqual(["rows is undefined"]);
  });
});
