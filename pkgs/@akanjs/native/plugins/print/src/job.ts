import { checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError, platform } from "../../../packages/core/src/index.ts";
import type { PrintOptions } from "./index.ts";

const MARK = "data-akan-native-print";
const NO_DIALOG_MS = 3000;
const PICTURES_MS = 5000;

const reset = (rules: Record<string, string>) =>
  Object.entries(rules)
    .map(([name, value]) => `${name}:${value}!important`)
    .join(";");

const UNCLIPPED = {
  inset: "auto",
  float: "none",
  margin: "0",
  "max-height": "none",
  overflow: "visible",
  transform: "none",
  translate: "none",
  "clip-path": "none",
  contain: "none",
  "content-visibility": "visible",
  opacity: "1",
};

//? Ancestors stay in the document, since the element inherits its font and its variables from them, but leave no trace
//? on paper: a scroll container or a fixed page would clip the element to one screen.
const ANCESTOR = {
  ...UNCLIPPED,
  display: "block",
  position: "static",
  width: "auto",
  "min-width": "0",
  "max-width": "none",
  height: "auto",
  "min-height": "0",
  padding: "0",
  border: "0",
  columns: "auto",
  background: "none",
  visibility: "hidden",
};

//? Android prints the web view's own colour under a page without a background: a dark sheet in night mode.
const CSS = `@media print{
[${MARK}="around"]{${reset(ANCESTOR)}}
:root[${MARK}="around"]{background:#fff!important}
[${MARK}="around"]::before,[${MARK}="around"]::after,[${MARK}="around"]>:not([${MARK}]){display:none!important}
[${MARK}="this"]{${reset({ ...UNCLIPPED, position: "relative", visibility: "visible" })}}
}`;

let styled = false;

//? A strict CSP (style-src without 'unsafe-inline') blocks a <style> added at runtime, not a constructed sheet.
function addStyles(): void {
  if (styled) return;
  styled = true;
  if (typeof CSSStyleSheet === "function" && "adoptedStyleSheets" in document) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return;
  }
  const style = document.createElement("style");
  style.textContent = CSS;
  (document.head ?? document.documentElement).append(style);
}

function find(element: unknown): Element {
  if (typeof element !== "string") {
    if (!(element instanceof Element)) throw invalidArgs("element must be an element or a selector");
    if (!document.contains(element)) throw new AkanNativeError("NOT_FOUND", "the element is not in the page");
    return element;
  }
  let found: Element | null;
  try {
    found = document.querySelector(element);
  } catch {
    throw invalidArgs(`element is not a selector: ${element}`);
  }
  if (!found) throw new AkanNativeError("NOT_FOUND", `no element matches ${element}`);
  return found;
}

/** Leaves only `target` on paper until the returned function is called. */
function isolate(target: Element): () => void {
  addStyles();
  const marked: Element[] = [];
  const mark = (el: Element, value: string) => {
    el.setAttribute(MARK, value);
    marked.push(el);
  };
  mark(target, "this");
  for (let el = target.parentElement; el; el = el.parentElement) mark(el, "around");
  return () => {
    for (const el of marked) el.removeAttribute(MARK);
  };
}

/**
 * Until the pictures and fonts of `root` are there. A shell prints what the page has when it is asked, and waits for
 * nothing; a picture that takes longer than `limitMs` is left out.
 */
export async function loaded(root: ParentNode, limitMs = PICTURES_MS): Promise<void> {
  const images = [...root.querySelectorAll("img")];
  if (root instanceof HTMLImageElement) images.push(root);
  const waits: Promise<unknown>[] = [document.fonts.ready];
  for (const image of images) {
    //? The engine asks for a lazy picture only near the screen, and printing scrolls nowhere.
    image.loading = "eager";
    if (image.complete) continue;
    waits.push(
      new Promise((resolve) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      }),
    );
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, limitMs);
  });
  await Promise.race([Promise.all(waits), late]);
  clearTimeout(timer);
}

function rename(title: string): () => void {
  const before = document.title;
  document.title = title;
  return () => {
    if (document.title === title) document.title = before;
  };
}

/** What crosses the bridge: everything but the element, which the page prepares itself. */
export type NativeJob<T> = Omit<T, "element">;

let last: Promise<unknown> = Promise.resolve();

/**
 * Prepares the page, runs `print` and puts the page back. One job at a time: two elements cannot be alone on the same
 * page, and WebView2 refuses a job while another one runs.
 */
export function withPrintJob<T extends PrintOptions, R>(
  options: T | undefined,
  print: (job: NativeJob<T>) => Promise<R>,
): Promise<R> {
  const job = last.then(async () => {
    const given = options ?? ({} as T);
    checkObject(given);
    const { element, ...rest } = given;
    if (rest.title !== undefined && typeof rest.title !== "string") throw invalidArgs("title must be a string");
    const undo: (() => void)[] = [];
    try {
      const target = () => (element === undefined || element === null ? null : find(element));
      const awaited = target();
      if (platform !== "web") await loaded(awaited ?? document);
      //? Asked again: the page may have drawn the element anew by now, and a mark on the old one would print everything.
      const alone = target();
      if (alone) undo.push(isolate(alone));
      if (rest.title) undo.push(rename(rest.title));
      return await print(rest);
    } finally {
      for (const back of undo.reverse()) back();
    }
  });
  last = job.catch(() => {});
  return job;
}

/**
 * window.print() until its dialog is closed. Engines answer it differently (Chromium blocks the page, Safari on a phone
 * returns at once), and all of them fire afterprint.
 */
export function printPage(noDialogMs = NO_DIALOG_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let began = false;
    const end = (error?: AkanNativeError) => {
      clearTimeout(timer);
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      if (error) reject(error);
      else resolve();
    };
    const before = () => {
      began = true;
      clearTimeout(timer);
    };
    const after = () => end();
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    window.print();
    //? An Android WebView has a print() that does nothing.
    if (!began)
      timer = setTimeout(
        () => end(new AkanNativeError("UNSUPPORTED", "this browser opened no print dialog")),
        noDialogMs,
      );
  });
}
