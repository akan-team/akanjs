import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentFilters } from "./documentFilters";
import { RegistryMetadataFingerprint } from "./registryMetadataFingerprint";

const source = `import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";

const sorts = { byName: { name: 1 } } as const;

export class NoteFilter extends from(cnst.Note, (filter) => ({
  query: { named: filter().arg("name", String).query((name) => ({ name })) },
  sort: { ...sorts },
})) {}

export class Note extends by(cnst.Note) {
  rename(name: string) {
    this.name = name;
    return this;
  }
}

export class NoteModel extends into(Note, NoteFilter, cnst.note, () => ({})) {}
`;

describe("DocumentFilters", () => {
  let root: string;
  let file: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "akan-document-filters-"));
    file = path.join(root, "lib/note/note.document.ts");
    await Bun.write(file, source);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("a save moves the filter with its queries and sorts, never with the document's or the model's own code", async () => {
    const filters = await DocumentFilters.of([root, path.join(root, "nothing")]);
    const stamp = async () => await RegistryMetadataFingerprint.of([root], () => true);
    const saves: [string, string, boolean][] = [
      ["this.name = name;", "this.name = name.trim();", false],
      ["() => ({})) {}\n", "() => ({})) {\n  async count() {\n    return 1;\n  }\n}\n", false],
      [
        "    return this;\n  }\n",
        "    return this;\n  }\n  async ping() {}\n  drop() {\n    try {\n    } catch {}\n  }\n",
        false,
      ],
      ["  drop() {\n", "  drop() {\n    this.name = null;\n", false],
      ["    return 1;\n", "    return 2;\n", false],
      ["byName: { name: 1 }", "byName: { name: 1 }, byAge: { age: 1 }", true],
      ['named: filter().arg("name", String)', 'titled: filter().arg("title", String)', true],
    ];
    for (const [from, to, isMoved] of saves) {
      const [text, before] = [await Bun.file(file).text(), await stamp()];
      await Bun.write(file, text.replace(from, to));
      expect(await Bun.file(file).text()).not.toBe(text);
      expect([to, filters.movedIn([file, path.join(root, "lib/note/note.service.ts")])]).toEqual([
        to,
        isMoved ? [file] : [],
      ]);
      expect([to, (await stamp()) !== before]).toEqual([to, isMoved]);
      expect(filters.movedIn([file])).toEqual([]);
    }
  });
});
