import { describe, expect, it } from "bun:test";
import { BROWSER_FLOOR } from "@akanjs/devkit/frontendBuild/browserFloor";
import { BuiltInScan } from "./BuiltInScan";
import { FloorReport } from "./FloorReport";
import { PageFiles } from "./PageFiles";

const usesIn = (...texts: string[]) =>
  BuiltInScan.unguarded(new Map(texts.map((text, idx) => [`/page/${idx}.js`, text])), BROWSER_FLOOR);
const namesIn = (...texts: string[]) => usesIn(...texts).map(({ name }) => name);

describe("BuiltInScan", () => {
  it("finds the calls that kept a page below Safari 18.4 from sending anything, as a build writes them", () => {
    const [chunk, maker] = [
      `import{a as mk}from"./1.js";class S{f(t){let s=mk(t.args);return(c)=>{let m=new Map(s.entries().map(([g,v],L)=>[g,v(c[L])]));return m}}}export{S as b};`,
      `function mk(e){return new Map(e.map((r)=>[r.name,(n)=>n]))}export{mk as a};`,
    ];
    expect(usesIn(chunk, maker)).toMatchObject([
      { file: "/page/0.js", name: "Iterator.map", since: { safari: 18.4, chrome: 122, firefox: 131 } },
    ]);
    expect(namesIn("function f(e){let{promise:a,resolve:s}=Promise.withResolvers();return s(e),a}")).toEqual([
      "Promise.withResolvers",
    ]);
  });

  it("finds a read that answers undefined where the property is missing", () => {
    expect(namesIn('const f=(e)=>{let i=new URLSearchParams(e);return i.size>0?"?"+i:""}')).toEqual([
      "URLSearchParams.size",
    ]);
    expect(namesIn("const f=(e)=>new Map(e).size+new Set(e).size")).toEqual([]);
  });

  it.each([
    ["Iterator.toArray", "function*g(){yield 1}export const f=()=>g().toArray()"],
    ["Iterator.some", "export const f=(e)=>e.values().some((t)=>t.on)"],
    ["Iterator.map", "export const f=(e)=>e.matchAll(/a/g).map(([t])=>t)"],
    ["Set.union", "export const f=(e,t)=>new Set(e).union(new Set(t))"],
    ["Set.isSubsetOf", "export const f=(e,t)=>e.isSubsetOf(t)"],
    ["Map.getOrInsertComputed", "export const f=(e,t)=>e.getOrInsertComputed(t,()=>[])"],
    ["Object.groupBy", "export const f=(e)=>Object.groupBy(e,(t)=>t.on)"],
    ["Map.groupBy", "export const f=(e)=>Map.groupBy(e,(t)=>t.on)"],
    ["Promise.try", "export const f=(e)=>Promise.try(e)"],
    ["Array.fromAsync", "export const f=(e)=>Array.fromAsync(e)"],
    ["Uint8Array.toBase64", "export const f=(e)=>new Uint8Array(e).toBase64()"],
    ["Error.captureStackTrace", "export const f=()=>{let e={};Error.captureStackTrace(e);return e.stack}"],
    ["AbortSignal.any", "export const f=(e)=>AbortSignal.any(e)"],
    ["Body.bytes", "export const f=async(e)=>(await fetch(e)).bytes()"],
    ["Math.sumPrecise", "export const f=(e)=>Math.sumPrecise(e)"],
    ["Navigator.setAppBadge", "export const f=(e)=>navigator.setAppBadge(e)"],
    ["URL.canParse", "export const f=(e)=>URL.canParse(e)"],
    ["Element.checkVisibility", "export const f=(e)=>e.checkVisibility()"],
    ["requestIdleCallback", "export const f=(e)=>window.requestIdleCallback(e)"],
    ["requestIdleCallback", "export const f=(e)=>requestIdleCallback(e)"],
    ["Temporal", "export const f=()=>Temporal.Now.instant()"],
    ["Intl.DurationFormat", 'export const f=()=>new Intl.DurationFormat("en")'],
    ["RegExp v flag", "export const f=/[a--b]/v"],
    ["RegExp modifiers", "export const f=/a(?i:b)/"],
    ["RegExp duplicate named groups", "export const f=/(?<y>a)|(?<y>b)/"],
    ["using", "export const f=(e)=>{using t=e();return t.on}"],
    ["import attributes", 'import e from"./a.json"with{type:"json"};export{e}'],
    ["for await over a ReadableStream", "export const f=async(e)=>{for await(let t of new Response(e).body)e(t)}"],
  ])("finds %s", (name, text) => {
    expect(namesIn(text)).toEqual([name]);
  });

  it.each([
    ["an array's own methods", "export const f=(e)=>[...e.entries()].map(([t])=>t).filter(Boolean)"],
    [
      "a class with a method of the name",
      "class J{entries(){return[]}take(){}}export const f=(e)=>new J().entries().map(e)",
    ],
    ["a typeof test", 'export const f=(e)=>typeof e.checkVisibility==="function"?e.checkVisibility():!0'],
    [
      "a test that leaves early",
      'function f(e){if(typeof e.getHTML!="function")return"";let t=()=>e.getHTML();return t()}',
    ],
    ["an optional call", "export const f=(e)=>e.checkVisibility?.({visibilityProperty:!0})??!0"],
    ["an `in` test", 'export const f=(e)=>{if("setAppBadge"in navigator)navigator.setAppBadge(e)}'],
    ["a method read to be tested", "export const f=(e)=>{let t=new Uint8Array(e).toHex;return t?t.call(e):null}"],
    [
      "a global behind typeof",
      'export const f=(e)=>typeof requestIdleCallback==="function"?requestIdleCallback(e):setTimeout(e,200)',
    ],
    [
      "a built-in the file fills in",
      '"function"!=typeof Promise.try&&(Promise.try=(e)=>new Promise((t)=>t(e())));export const f=(e)=>Promise.try(e)',
    ],
    ["a name in a text", 'export const f="Promise.withResolvers() and x.entries().map()"'],
    ["what every browser at the floor has", "export const f=(e)=>structuredClone(e.toSorted()).findLast(Boolean)"],
    ["a lookbehind and a named group", "export const f=/(?<!a)(?<y>b)(?:c)/u"],
  ])("leaves %s alone", (_what, text) => {
    expect(namesIn(text)).toEqual([]);
  });

  it("does not take one function's test for another's", () => {
    const text = "const a=(e)=>e.showPopover?1:0;const b=(e)=>e.showPopover();export{a,b}";
    expect(namesIn(text)).toEqual(["HTMLElement.showPopover"]);
  });

  it("compares with the floor it is given", () => {
    const text = new Map([["/page/0.js", "export const f=(e)=>Promise.withResolvers(e.values().map(e))"]]);
    const names = (floor: typeof BROWSER_FLOOR) => BuiltInScan.unguarded(text, floor).map(({ name }) => name);
    expect(names({ chrome: 119, safari: 17.4, firefox: 121 })).toEqual(["Iterator.map"]);
    expect(names({ chrome: 122, safari: 18.4, firefox: 131 })).toEqual([]);
  });
});

describe("FloorReport", () => {
  const call = new Map([["/page/a.js", 'export const save=(e)=>e({suggestedName:"a"}).then((t)=>t.createWritable())']]);
  const entry = { name: "FileSystemFileHandle.createWritable", reason: "the picker's browsers have it" };
  const reportOf = (...allowed: { name: string; within?: string; file?: string; reason: string }[]) => {
    const report = new FloorReport(BROWSER_FLOOR, allowed);
    report.scan("app", call);
    return report;
  };

  it("fails on a use and says which browsers lack it", () => {
    expect(reportOf().isFailed({ isWhole: true })).toBe(true);
    expect(reportOf().lines({ isWhole: true }).join("\n")).toContain(
      "FileSystemFileHandle.createWritable (Safari from 26)",
    );
  });

  it("passes a use the allowlist names by text minifying keeps", () => {
    expect(reportOf({ ...entry, within: "suggestedName" }).isFailed({ isWhole: true })).toBe(false);
    expect(reportOf({ ...entry, file: "/a.js" }).isFailed({ isWhole: true })).toBe(false);
    expect(reportOf({ ...entry, within: "anotherName" }).isFailed({ isWhole: false })).toBe(true);
  });

  it("fails on an entry nothing matches, once every app was scanned", () => {
    const report = reportOf({ ...entry, within: "suggestedName" }, { ...entry, name: "URL.parse" });
    expect(report.isFailed({ isWhole: false })).toBe(false);
    expect(report.isFailed({ isWhole: true })).toBe(true);
  });
});

describe("PageFiles", () => {
  it("reads a document's inline scripts and none of its data", () => {
    const html = `<script type="application/json">{"a":1}</script><script nonce="n">run()</script>
<script type="module" src="/a.js"></script><script type="importmap">{}</script><script type="module">boot()</script>`;
    expect(PageFiles.scriptsOf(html)).toEqual(["run()", "boot()"]);
  });
});
