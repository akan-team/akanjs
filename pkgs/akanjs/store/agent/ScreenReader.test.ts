import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";

let ScreenReader: typeof import("./ScreenReader").ScreenReader;
let ScreenTarget: typeof import("./ScreenTarget").ScreenTarget;

beforeAll(async () => {
  ({ ScreenReader } = await import("./ScreenReader"));
  ({ ScreenTarget } = await import("./ScreenTarget"));
});

const readOf = (html: string) => {
  document.body.innerHTML = html;
  return ScreenReader.read();
};

describe("ScreenReader", () => {
  test("keeps heading levels, list bullets, and the page title", () => {
    document.title = "Quickstart";
    const text = readOf("<h1>Intro</h1><h3>Steps</h3><p>Read this.</p><ul><li>one</li><li>two</li></ul>");
    expect(text.startsWith("Page: Quickstart")).toBe(true);
    expect(text).toContain("\n# Intro");
    expect(text).toContain("\n### Steps");
    expect(text).toContain("\nRead this.");
    expect(text).toContain("\n- one");
    expect(text).toContain("\n- two");
  });

  test("an image is named whether or not it carries an alt", () => {
    const text = readOf('<p><img alt="Q3 revenue" src="/a.png" /><img src="/b.png" /></p>');
    expect(text).toContain("[image: Q3 revenue]");
    expect(text).toContain("[image]");
    expect(text).not.toContain("/a.png");
  });

  test("the address rides only when it was asked for, and never for a data URL", () => {
    document.body.innerHTML =
      '<p><img alt="chart" src="/a.png" /><img src="/b.png" /><img alt="inline" src="data:image/png;base64,AAAA" /></p>';
    const text = ScreenReader.read(null, { images: true });
    expect(text).toContain("[image: chart](/a.png)");
    expect(text).toContain("[image](/b.png)");
    expect(text).toContain("[image: inline]");
    expect(text).not.toContain("base64");
  });

  test("keeps a link's href inline in its sentence", () => {
    const text = readOf('<p>See <a href="/docs">the docs</a> now</p><a href="/docs">/docs</a>');
    expect(text).toContain("See the docs (/docs) now");
    expect(text).not.toContain("/docs (/docs)");
  });

  test("prints a CSR link's path, which it names as `data-href`", () => {
    expect(readOf('<p>See <a data-href="/en/faq">the FAQ</a></p>')).toContain("See the FAQ (/en/faq)");
    const drawn = '<p>See <a data-href="/en/faq" href="/en/faq?csr=true">the FAQ</a></p>';
    expect(readOf(drawn)).toContain("See the FAQ (/en/faq)");
  });

  test("never prints a script or data href, whatever its case", () => {
    const text = readOf(
      '<p><a href="JavaScript:void(0)">menu</a> <a href="data:text/csv;base64,AAAA">export</a> ' +
        '<a href="vbscript:run">legacy</a></p>',
    );
    expect(text).toContain("legacy");
    expect(text).not.toContain("(");
    expect(text).not.toContain("base64");
    expect(text).not.toContain("vbscript");
  });

  test("skips scripts, hidden subtrees, and the agent's own UI", () => {
    const text = readOf(
      '<p>visible</p><script>secretCode()</script><div hidden>gone</div><div aria-hidden="true">gone too</div>' +
        '<div style="display:none">styled away</div><aside data-agent-ui=""><p>transcript</p></aside>',
    );
    expect(text).toContain("visible");
    expect(text).not.toContain("secretCode");
    expect(text).not.toContain("gone");
    expect(text).not.toContain("styled away");
    expect(text).not.toContain("transcript");
  });

  // happy-dom's checkVisibility() is true for `display: contents`, unlike Chrome's, so the verdict is stubbed.
  test("reads through a display:contents wrapper, which has no box of its own", () => {
    document.body.innerHTML = '<div id="wrap" style="display:contents"><p>wrapped body</p></div>';
    const wrap = document.getElementById("wrap") as HTMLElement;
    wrap.checkVisibility = () => false;
    expect(ScreenReader.read()).toContain("wrapped body");
  });

  test("leaves a named marker where a skipped region was, and reads it when it is asked for by name", () => {
    const text = readOf(
      '<p>plain body</p><footer data-agent-skip="site footer"><h2>Legal</h2><p>terms body</p></footer>',
    );
    expect(text).toContain("plain body");
    expect(text).toContain("[skipped: site footer]");
    expect(text).not.toContain("terms body");
    const region = ScreenTarget.container("site footer");
    expect(ScreenReader.read(region)).toContain("terms body");
  });

  test("a skipped region with an anchor prints it, and one with no label falls back to its tag", () => {
    const text = readOf('<footer id="footer" data-agent-skip="site footer">a</footer><nav data-agent-skip="">b</nav>');
    expect(text).toContain("[skipped: site footer (#footer)]");
    expect(text).toContain("[skipped: nav]");
  });

  test("a region that is both skipped and unrendered leaves no marker claiming it is there", () => {
    const text = readOf('<p>plain body</p><footer data-agent-skip="site footer" hidden>terms body</footer>');
    expect(text).toContain("plain body");
    expect(text).not.toContain("skipped");
  });

  test("reads controls by their akan annotation and never a password's value", () => {
    const text = readOf(
      '<input data-akan-state="task.title" value="Draft plan" />' +
        '<input type="password" value="hunter2" placeholder="pw" />' +
        '<input type="checkbox" name="done" checked />' +
        '<button data-akan-action="submitTask">Save</button>',
    );
    expect(text).toContain('[input task.title: "Draft plan"]');
    expect(text).not.toContain("hunter2");
    expect(text).toContain("[checkbox done: on]");
    expect(text).toContain("[button: Save → submitTask]");
  });

  test("names a one-time code, a card number or a private field without reading its value", () => {
    const text = readOf(
      '<input autocomplete="one-time-code" name="otp" value="482913" />' +
        '<input autocomplete="shipping cc-number" name="card" value="4111111111111111" />' +
        '<input data-agent-private name="ssn" value="900-00-0000" />' +
        '<select data-agent-private name="plan"><option selected>Gold</option></select>' +
        '<input autocomplete="email" name="email" value="a@example.test" />',
    );
    expect(text).toContain("[input otp]");
    expect(text).toContain("[input card]");
    expect(text).toContain("[input ssn]");
    expect(text).toContain("[select plan]");
    for (const secret of ["482913", "4111111111111111", "900-00-0000", "Gold"]) expect(text).not.toContain(secret);
    expect(text).toContain('[input email: "a@example.test"]');
  });

  test("a private region reads as a marker, even when asked for by name, and is no target", () => {
    const text = readOf(
      "<p>public body</p>" +
        '<section id="billing" data-agent-private="billing details"><h2>Card on file</h2><p>Visa 1111</p>' +
        '<img src="/card.png" alt="card" /></section>',
    );
    expect(text).toContain("public body");
    expect(text).toContain("[private: billing details]");
    expect(text).not.toContain("Visa 1111");
    expect(text).not.toContain("Card on file");
    const section = document.getElementById("billing");
    expect(ScreenReader.read(section)).not.toContain("Visa 1111");
    const heading = document.querySelector("h2");
    if (!heading) throw new Error("expected the heading");
    expect(ScreenReader.readFrom(heading as HTMLElement)).not.toContain("Visa 1111");
    expect(ScreenTarget.heading("Card on file")).toBeNull();
    expect(ScreenTarget.container("billing")).toBeNull();
  });

  test("says a control is disabled, so a refused write is a fact the agent could read first", () => {
    const text = readOf(
      '<input data-akan-state="task.title" value="Pinned" disabled />' +
        '<input data-akan-state="task.slug" value="open" />' +
        '<input type="checkbox" name="done" checked aria-disabled="true" />' +
        '<button data-akan-action="submitTask" disabled>Save</button>',
    );
    expect(text).toContain('[input task.title (disabled): "Pinned"]');
    expect(text).toContain('[input task.slug: "open"]');
    expect(text).toContain("[checkbox done (disabled): on]");
    expect(text).toContain("[button (disabled): Save → submitTask]");
  });

  test("truncates past the limit and says so", () => {
    const text = readOf(`<p>${"a".repeat(ScreenReader.limit + 500)}</p>`);
    expect(text.length).toBeLessThan(ScreenReader.limit + 100);
    expect(text).toContain("truncated");
  });

  test("a heading carries the anchor of the section it opens", () => {
    const text = readOf(
      `<div id="images-env"><h2>Images And Public Env</h2><p>body</p></div>
       <div id="two-headings"><h2>First</h2><h2>Second</h2></div>`,
    );
    expect(text).toContain("## Images And Public Env (#images-env)");
    expect(text).toContain("## First (#two-headings)");
    expect(text).toContain("## Second");
    expect(text).not.toContain("Second (#two-headings)");
  });

  test("a truncated read names the sections below the cut, so they can still be reached", () => {
    const filler = `<p>${"a".repeat(ScreenReader.limit)}</p>`;
    const text = readOf(
      `${filler}<div id="images-env"><h2>Images And Public Env</h2><p>body</p></div>
       <div id="defaults"><h2>Defaults</h2><p>body</p></div>`,
    );
    expect(text).toContain("Further down, unread:");
    expect(text).toContain("## Images And Public Env (#images-env)");
    expect(text).toContain("## Defaults (#defaults)");
  });

  test("a heading below even the walk budget is still named", () => {
    const filler = `<p>${"b".repeat(ScreenReader.limit * 2 + 100)}</p>`;
    const text = readOf(`${filler}<div id="build-runtime"><h2>Build And Runtime</h2><p>body</p></div>`);
    expect(text).toContain("## Build And Runtime (#build-runtime)");
  });

  test("readFrom reads one heading's section and stops at the next of the same level", () => {
    document.body.innerHTML = `
      <main>
        <h2>Alpha</h2><p>alpha body</p><h3>Alpha Detail</h3><p>detail body</p>
        <h2>Beta</h2><p>beta body</p>
      </main>`;
    const heading = [...document.querySelectorAll("h2")].find((el) => el.textContent === "Alpha");
    const text = ScreenReader.readFrom(heading as HTMLElement);
    expect(text).toContain("## Alpha");
    expect(text).toContain("alpha body");
    expect(text).toContain("detail body");
    expect(text).not.toContain("beta body");
  });

  test("readFrom climbs past the title wrapper to the section that holds the heading", () => {
    document.body.innerHTML = `
      <div id="images-env"><div class="title"><h2>Images And Public Env</h2></div><p>public env body</p></div>
      <div id="defaults"><div class="title"><h2>Defaults</h2></div><p>defaults body</p></div>`;
    const heading = document.querySelector("#images-env h2");
    const text = ScreenReader.readFrom(heading as HTMLElement);
    expect(text).toContain("public env body");
    expect(text).not.toContain("defaults body");
  });
});
