import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { UnreadSignalNames } from "./unreadSignalNames";

const options = "{ guards: { root: Public, get: Public, cru: Public } }";
const inOrg = "inOrg: init().search('orgId', ID).exec(function () { return this.noteService.queryAny(); })";
const file = "apps/demo/lib/note/note.signal.ts";
const unreadIn = (...lines: string[]) => {
  const sourceFile = ts.createSourceFile(file, lines.join("\n"), ts.ScriptTarget.Latest, true);
  return UnreadSignalNames.of({ file, sourceFile }, "note");
};

describe("the names of a signal file a build cannot read", () => {
  test("says nothing of a slice and an endpoint written in their calls, with what a lib or another service adds", () => {
    expect(
      unreadIn(
        `export class NoteSlice extends slice(srv.note, ${options}, (init) => ({ ${inOrg} }), ...note.slices) {}`,
        `export class NoteEndpoint extends endpoint(srv.note.with(srv.user), ({ query }) => ({ noteCount: query(Int) })) {}`,
        "export class NoteInternal extends internal(srv.note, jobs) {}",
        "export class NoteServer extends serverSignal(NoteEndpoint, NoteInternal, NoteSlice) {}",
      ),
    ).toEqual([]);
    expect(unreadIn(`export class NoteSlice extends slice(srv.note, options, () => ({})) {}`)).toEqual([]);
  });

  test("names the line that keeps them elsewhere and what to write instead", () => {
    const [kept, ...others] = unreadIn(
      `const list = (init) => ({ ${inOrg} });`,
      `export class NoteSlice extends slice(srv.note, ${options}, list) {}`,
    );
    expect(others).toEqual([]);
    expect(kept).toEqual({
      file,
      line: 2,
      message:
        "a build cannot read the names `NoteSlice` declares, because they are kept in `list`, so every page that uses one loads every module's code and texts",
      fix: "write the keys in the call: `slice(srv.note, { guards: … }, (init) => ({ inOrg: init()… }))`",
    });
  });

  test("finds each other way of keeping them out of the call", () => {
    const said = (...lines: string[]) => unreadIn(...lines).map(({ line, message }) => [line, message.split(", ")[1]]);
    expect(said(`export class NoteSlice extends slice(srv.note, ${options}, (init) => list) {}`)).toEqual([
      [1, "because its function returns no object written there"],
    ]);
    expect(
      said(`export class NoteSlice extends slice(srv.note, ${options}, (init) => ({`, `  ...shared,`, "})) {}"),
    ).toEqual([[2, "because `...shared` names no key"]]);
    expect(
      said("const service = srv.note;", "export class NoteEndpoint extends endpoint(service, () => ({})) {}"),
    ).toEqual([[2, "because its service is `service`"]]);
    expect(said("export class NoteEndpoint extends endpoint(srv.note, list) {}")).toEqual([
      [1, "because they are kept in `list`"],
    ]);
    expect(
      said(`const Base = slice(srv.note, ${options}, () => ({}));`, "export class NoteSlice extends Base {}"),
    ).toEqual([[2, "because it extends `Base`"]]);
  });
});
