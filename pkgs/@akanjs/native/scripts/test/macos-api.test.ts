import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { MACOS_MIN } from "../../packages/cli/src/platforms/macos.ts";
import {
  apiProblems,
  linkedFrameworks,
  LIST,
  type NewerApi,
  type NewerNames,
  newerNames,
  pinnedCrates,
  privateProblems,
  shellFiles,
} from "../macos-api.ts";

const list = JSON.parse(readFileSync(LIST, "utf8")) as NewerApi;
const newer: NewerNames = {
  selectors: { "setGlass:tint:": "26.0", glassStyle: "26.0", shine: "26.0" },
  classes: { NSGlassView: "26.0" },
  symbols: { CGGlassCreate: "26.0", NSGlassDidChangeNotification: "26.0" },
};
const problemsOf = (text: string) => apiProblems([{ name: "a.rs", text }], newer);

describe("the macOS shell and the earliest macOS it runs on", () => {
  test("nothing it calls came later than MACOS_MIN, and what is private is asked for", () => {
    const files = shellFiles();
    expect(files.length).toBeGreaterThan(20);
    expect(apiProblems(files, list)).toEqual([]);
    expect(privateProblems(files)).toEqual([]);
  });

  test("the list was read for this minimum, these frameworks and these crates (bun scripts/macos-api.ts)", () => {
    expect(list.macos).toBe(MACOS_MIN);
    expect(list.crates).toEqual(pinnedCrates());
    expect(linkedFrameworks(shellFiles()).filter((name) => !list.frameworks.includes(name))).toEqual([]);
  });
});

describe("the check", () => {
  test("a selector is found sent, chosen and as an objc2 method, over several lines and inside another send", () => {
    for (const code of [
      "let _: () = msg_send![&*view, setGlass: glass, tint: color(1, 2)];",
      "msg_send![\n  view,\n  setGlass: a,\n  tint: b\n]",
      "msg_send![msg_send![view, window], setGlass: a, tint: b]",
      "button.setAction(Some(sel!(setGlass:tint:)));",
      "view.setGlass_tint(&glass, &color);",
      "NSView::setGlass_tint(&view, &glass, &color);",
    ])
      expect(problemsOf(code)).toEqual([
        "a.rs: setGlass:tint: came with macOS 26.0: ask respondsToSelector for it first",
      ]);
    expect(problemsOf("msg_send![view, shine]")).toHaveLength(1);
  });

  test("asked for first, it may be sent; asking for another one does not count", () => {
    const send = "msg_send![view, setGlass: a, tint: b]";
    expect(problemsOf(`if view.respondsToSelector(sel!(setGlass:tint:)) { ${send} }`)).toEqual([]);
    expect(problemsOf(`let can: bool = msg_send![view, respondsToSelector: sel!(setGlass:tint:)]; ${send}`)).toEqual(
      [],
    );
    expect(problemsOf(`let glass = sel!(setGlass:tint:); if view.respondsToSelector(glass) { ${send} }`)).toEqual([]);
    expect(problemsOf(`if view.respondsToSelector(sel!(glassStyle)) { ${send} }`)).toHaveLength(1);
  });

  test("a class may be looked up and not named, and a function or constant is never linked", () => {
    expect(problemsOf('AnyClass::get(c"NSGlassView")')).toEqual([]);
    expect(problemsOf("NSGlassView::new(mtm)")).toEqual([
      "a.rs: class NSGlassView came with macOS 26.0: look it up with AnyClass::get, and answer UNSUPPORTED without it",
    ]);
    expect(
      problemsOf('extern "C" { fn CGGlassCreate(); static NSGlassDidChangeNotification: *const NSString; }'),
    ).toHaveLength(2);
  });

  test("a comment, a text and Rust's own one-word method are no call", () => {
    expect(
      problemsOf('// view.setGlass_tint(a)\nlog("CGGlassCreate https://a.example/NSGlassView"); light.shine();'),
    ).toEqual([]);
  });

  test("a private selector is asked for whatever the list says", () => {
    const of = (text: string) => privateProblems([{ name: "a.rs", text }]);
    expect(of("msg_send![view, _glass]")).toEqual(["a.rs: _glass is private: ask respondsToSelector for it first"]);
    expect(of("if view.respondsToSelector(sel!(_glass)) { msg_send![view, _glass] }")).toEqual([]);
  });

  test("a selector the shell adds to a class is not sent, and a send of it elsewhere still is", () => {
    const of = (text: string) => privateProblems([{ name: "a.rs", text }]);
    expect(of('add(class, sel!(_webView:printFrame:), imp, c"v@:@@");')).toEqual([]);
    expect(of("class_addMethod(class as *const AnyClass as *mut AnyClass, sel!(_glass), imp, types)")).toEqual([]);
    expect(of('add(class, sel!(_glass), imp, c"v@:"); msg_send![view, _glass]')).toEqual([
      "a.rs: _glass is private: ask respondsToSelector for it first",
    ]);
  });
});

test("reads clang's tree: a member is as new as its class, and a name as old as its first declaration", async () => {
  async function* tree() {
    yield* [
      "|-ObjCInterfaceDecl 0x1 <a.h:1:1, line:9:2> line:1:12 NSView",
      "| |-ObjCMethodDecl 0x2 <line:2:1, col:9> col:1 - shine 'void'",
      "| |-ObjCMethodDecl 0x3 <line:3:1, col:9> col:1 - setGlass:tint: 'void'",
      "| | |-ParmVarDecl 0x4 <col:3, col:9> col:9 glass 'id'",
      '| | `-AvailabilityAttr 0x5 <a.h:3:1, col:9> macos 26.0 0 0 "" "" 0',
      "| `-ObjCPropertyDecl 0x6 <line:4:1, col:9> col:9 tint 'NSColor *' readwrite",
      '|   `-AvailabilityAttr 0x7 <a.h:4:1, col:9> macos 26.1 0 0 "" "" 0',
      "|-ObjCInterfaceDecl 0x8 <line:10:1, line:19:2> line:10:12 NSGlassView",
      '| |-AvailabilityAttr 0x9 <a.h:10:1, col:9> macos 26.0 0 0 "" "" 0',
      "| |-ObjCMethodDecl 0xa <line:11:1, col:9> col:1 implicit - glassStyle 'void'",
      "| `-ObjCMethodDecl 0xb <line:12:1, col:9> col:1 - shine 'void'",
      "|-FunctionDecl 0xc <line:20:1, col:9> col:9 CGGlassCreate 'void (void)' extern",
      '| `-AvailabilityAttr 0xd <a.h:20:1, col:9> macos 26.4 0 0 "" "" 0',
      "`-FunctionDecl 0xe <line:21:1, col:9> col:9 CGOld 'void (void)' extern",
      '  `-AvailabilityAttr 0xf <a.h:21:1, col:9> macos 15.4 0 0 "" "" 0',
    ];
  }
  expect(await newerNames(tree(), "15.4")).toEqual({
    selectors: { glassStyle: "26.0", "setGlass:tint:": "26.0" },
    classes: { NSGlassView: "26.0" },
    symbols: { CGGlassCreate: "26.4" },
  });
});

test("the nightly starts the sample app on the floor's macOS", async () => {
  const workflow = new URL("../../../../../.github/workflows/nightly-e2e.yml", import.meta.url);
  const { jobs } = Bun.YAML.parse(await Bun.file(workflow).text()) as { jobs: Record<string, { "runs-on"?: string }> };
  const floor = `macos-${parseInt(MACOS_MIN, 10)}`;
  expect(jobs[`${floor}-app`]?.["runs-on"]).toBe(floor);
});
