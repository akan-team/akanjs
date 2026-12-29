import { beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testHelpers";
import { PreviewChrome } from "./PreviewChrome";
import type { PreviewStep } from "./PreviewStepRunner";
import { PreviewView } from "./PreviewView";

const serve = (html: string, status = 200) =>
  Bun.serve({ port: 0, fetch: () => new Response(html, { status, headers: { "content-type": "text/html" } }) });

const browserTestMs = PreviewView.startTimeoutMs + 30_000;
//? Chrome starts once per process and took ~35 s on a cold CI runner: one stuck past this is killed and started again.
const browserStartDeadlineMs = 45_000;

const startBrowser = async () => {
  const open = () =>
    PreviewView.probe("about:blank", { startTimeoutMs: browserStartDeadlineMs, timeoutMs: browserStartDeadlineMs });
  try {
    await open();
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("Timed out starting")) throw error;
    Bun.WebView.closeAll();
    await Bun.sleep(100);
    await open();
  }
};
//? Chrome on a hosted Mac has no display to sync to and retries it without end, which starves these start-time bounds.
const isHostedMac = process.platform === "darwin" && !!process.env.CI;
const slowChromeRuns = PreviewView.isAvailable("chrome") && process.platform !== "win32" && !isHostedMac;

const withSlowChrome = async (body: string, startSeconds = 3) => {
  const dir = await mkdtemp(path.join(tmpdir(), "akan-slow-chrome-"));
  const chrome = path.join(dir, "chrome");
  const chromeLog = path.join(dir, "chrome.log");
  //? Bun.WebView sends the browser's stderr to /dev/null, which would hide why it died.
  await writeFile(
    chrome,
    `#!/bin/sh\nexec 2>>"${chromeLog}"\nsleep ${startSeconds}\nexec "${PreviewChrome.executable()}" "$@"\n`,
  );
  await chmod(chrome, 0o755);
  const script = `const { PreviewView } = await import(${JSON.stringify(path.join(import.meta.dir, "PreviewView.ts"))});\n${body}`;
  //? Chrome is spawned once per process, so only a fresh process takes the slow executable.
  const child = Bun.spawn([process.execPath, "-e", script], {
    env: { ...process.env, [PreviewChrome.pathEnvKey]: chrome },
    stdout: "pipe",
    stderr: "pipe",
    timeout: PreviewView.startTimeoutMs + 15_000,
  });
  try {
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const chromeErr = await Bun.file(chromeLog)
      .text()
      .catch(() => "");
    return { code, out: out.trim(), log: `${err}\nChrome's stderr:\n${chromeErr}` };
  } finally {
    child.kill();
    await TestFolders.remove(dir);
  }
};

describe("PreviewView", () => {
  beforeAll(
    async () => {
      if (PreviewView.available) await startBrowser();
    },
    browserStartDeadlineMs * 2 + 5_000,
  );

  test("formats a console call the way the console prints it", () => {
    expect(PreviewView.formatConsole(["%cstyled%c %s of %d", "color:red", "", "two", 3, "extra"])).toBe(
      "styled two of 3 extra",
    );
    expect(PreviewView.formatConsole(["a\n\n\n  \nb"])).toBe("a\nb");
    expect(PreviewView.formatConsole(["x".repeat(2_000)])).toHaveLength(1_500);
  });

  test.skipIf(!PreviewView.available)(
    "finds an empty body and a console error on a real page",
    async () => {
      const server = serve('<!doctype html><html><body></body><script>console.error("boom")</script></html>');
      try {
        const probe = await PreviewView.probe(`http://localhost:${server.port}/`);
        expect(probe.pageErrors.join(" ")).toContain("rendered empty");
        expect(probe.consoleErrors.join(" ")).toContain("boom");
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  test.skipIf(!PreviewView.available)(
    "reads the status, the live title, a failed dev build and a page wider than the viewport",
    async () => {
      const server = serve(
        [
          "<!doctype html><html><head><title>Before</title></head><body>",
          '<div style="width:900px">wide</div>',
          '<div class="__akan_hmr_overlay" data-status="error">Build failed: page.tsx</div>',
          '<script>document.title = "After";</script>',
          "</body></html>",
        ].join(""),
        404,
      );
      try {
        const probe = await PreviewView.probe(`http://localhost:${server.port}/missing`, { width: 390, height: 844 });
        expect(probe.status).toBe(404);
        expect(probe.title).toBe("After");
        expect(probe.text).toBe("wide Build failed: page.tsx");
        expect(probe.pageErrors).toEqual(["The dev build failed: Build failed: page.tsx"]);
        expect(probe.domFindings.join(" ")).toContain("first wider element: div");
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  test.skipIf(!PreviewView.available)(
    "says when a page shows a password field, and not when the field is hidden",
    async () => {
      const shown = serve('<!doctype html><title>Sign in</title><body><form><input type="password"></form></body>');
      const hidden = serve(
        '<!doctype html><title>Desk</title><body><h1>Desk</h1><input type="password" style="display:none"></body>',
      );
      try {
        expect((await PreviewView.probe(`http://localhost:${shown.port}/`)).signInForm).toBe(true);
        expect((await PreviewView.probe(`http://localhost:${hidden.port}/`)).signInForm).toBe(false);
      } finally {
        shown.stop(true);
        hidden.stop(true);
      }
    },
    browserTestMs,
  );

  test.skipIf(!PreviewView.available)(
    "waits for a selector that a page draws after its first client-side read",
    async () => {
      const server = serve(
        "<!doctype html><title>Late</title><body><script>setTimeout(() => { document.body.innerHTML = '<p id=\"ready\">drawn</p>'; }, 1500);</script></body>",
      );
      try {
        const probe = await PreviewView.probe(`http://localhost:${server.port}/`, { waitFor: "#ready" });
        expect(probe.text).toBe("drawn");
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  test.skipIf(!PreviewView.available)(
    "fails naming the selector when it never appears before the timeout",
    async () => {
      const server = serve("<!doctype html><title>Blank</title><body>blank</body>");
      try {
        await expect(
          PreviewView.probe(`http://localhost:${server.port}/`, { waitFor: "#never", timeoutMs: 2_000 }),
        ).rejects.toThrow('waiting for selector "#never"');
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  const stepPage = [
    "<!doctype html><title>Desk</title><body>",
    '<button id="open" onclick="document.getElementById(\'panel\').hidden = false">open</button>',
    '<div id="panel" hidden><input id="name" value="Ada Lovelace, the first of the programmers">',
    "<button id=\"save\" onclick=\"document.title = document.getElementById('name').value; console.error('save failed')\">save</button></div>",
    '<div style="height:2000px"></div><button id="below" onclick="history.pushState({}, \'\', \'/below\')">below</button>',
    '<button id="off" disabled>off</button><button id="ghost" style="display:none">ghost</button>',
    "</body>",
  ].join("");

  for (const engine of ["webkit", "chrome"] as const) {
    test.skipIf(!PreviewView.isAvailable(engine))(
      `runs click and type steps in order on ${engine} and reads what they left`,
      async () => {
        const server = serve(stepPage);
        try {
          const probe = await PreviewView.probe(`http://localhost:${server.port}/`, {
            engine,
            width: 390,
            height: 844,
            steps: [
              { action: "click", selector: "#open" },
              { action: "type", selector: "#name", text: "!" },
              { action: "click", selector: "#save" },
              { action: "click", selector: "#below" },
            ],
            waitFor: "#panel",
          });
          expect(probe.stepError).toBeNull();
          expect(probe.title).toBe("Ada Lovelace, the first of the programmers!");
          expect(probe.consoleErrors.join(" ")).toContain("save failed");
          expect(probe.visited.map((url) => new URL(url).pathname)).toEqual(["/", "/", "/", "/", "/below"]);
        } finally {
          server.stop(true);
        }
      },
      browserTestMs,
    );

    test.skipIf(!PreviewView.isAvailable(engine))(
      `names the step that could not run on ${engine}, and why`,
      async () => {
        const server = serve(stepPage);
        const errorOf = async (steps: PreviewStep[], waitFor?: string, timeoutMs = 8_000) =>
          (await PreviewView.probe(`http://localhost:${server.port}/`, { engine, steps, waitFor, timeoutMs }))
            .stepError;
        const errorAtOnceOf = (step: PreviewStep) => errorOf([step], undefined, 30_000);
        try {
          const [missing, unseen, disabled, invalid, noText, afterSteps] = await Promise.all([
            errorOf([{ action: "click", selector: "#never" }]),
            errorOf([{ action: "click", selector: "#ghost" }]),
            errorOf([{ action: "click", selector: "#off" }]),
            errorAtOnceOf({ action: "click", selector: "##" }),
            errorAtOnceOf({ action: "type", selector: "#open", text: "x" }),
            errorOf([{ action: "click", selector: "#open" }], "#never"),
          ]);
          expect(missing).toBe('step 1 of 1, click "#never": no element matches the selector');
          expect(unseen).toContain("not visible");
          expect(disabled).toContain("disabled");
          expect(invalid).toContain("not a valid CSS selector");
          expect(noText).toContain("takes no text");
          expect(afterSteps).toBe('after the steps, waiting for "#never": no element matches the selector');
        } finally {
          server.stop(true);
        }
      },
      browserTestMs,
    );
  }

  test.skipIf(!PreviewView.available)(
    "waits for React to take a server-rendered Akan page over before acting on it",
    async () => {
      const server = serve(
        [
          '<!doctype html><title>SSR</title><body><button id="go">go</button><script>self.__RSC_CHUNKS__ = [];',
          "setTimeout(() => { const go = document.getElementById('go'); go.__reactFiber$test = {};",
          "go.onclick = () => { document.title = 'went'; }; }, 1500);</script></body>",
        ].join("\n"),
      );
      try {
        const probe = await PreviewView.probe(`http://localhost:${server.port}/`, {
          steps: [{ action: "click", selector: "#go" }],
        });
        expect(probe.stepError).toBeNull();
        expect(probe.title).toBe("went");
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  test.skipIf(!PreviewView.available)(
    "gives up on a server that takes the connection and never answers",
    async () => {
      const server = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => undefined) });
      try {
        await expect(PreviewView.probe(`http://localhost:${server.port}/`, { timeoutMs: 1_500 })).rejects.toThrow(
          "Timed out loading",
        );
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  test.skipIf(!slowChromeRuns)(
    "starts the page's bound once the browser is up, however long Chrome takes to spawn",
    async () => {
      const server = serve("<!doctype html><title>Up</title><body>up</body>");
      try {
        const { code, out, log } = await withSlowChrome(
          `const probe = await PreviewView.probe("http://localhost:${server.port}/", { engine: "chrome", timeoutMs: 5_000 });
console.log(probe.text);`,
          7,
        );
        expect(out, log).toBe("up");
        expect(code, log).toBe(0);
      } finally {
        server.stop(true);
      }
    },
    browserTestMs,
  );

  test.concurrent.skipIf(!slowChromeRuns)(
    "gives a later page only its own bound for a browser that missed its start, and recovers once it is up",
    async () => {
      const { code, out, log } = await withSlowChrome(
        `const open = () =>
  PreviewView.probe("about:blank", { engine: "chrome", startTimeoutMs: 1_500, timeoutMs: 1_000 }).then(
    () => "opened",
    (error) => error.message,
  );
console.log(await open());
console.log(await open());
let late = await open();
for (let tries = 0; late.startsWith("Timed out starting") && tries < 100; tries++) late = await open();
console.log(late);
Bun.WebView.closeAll();
await Bun.sleep(500);
console.log(await open());
Bun.WebView.closeAll();`,
        4,
      );
      expect(out, log).toBe(
        [
          "Timed out starting the chrome browser after 1.5 s.",
          "Timed out starting the chrome browser after 1 s.",
          "opened",
          "Timed out starting the chrome browser after 1.5 s.",
        ].join("\n"),
      );
      expect(code, log).toBe(0);
    },
    browserTestMs,
  );

  test.concurrent.skipIf(!slowChromeRuns)(
    "gives a browser killed after it missed its start the full bound for its next start",
    async () => {
      const { code, out, log } = await withSlowChrome(
        `const open = () =>
  PreviewView.probe("about:blank", { engine: "chrome", startTimeoutMs: 1_500, timeoutMs: 1_000 }).then(
    () => "opened",
    (error) => error.message,
  );
console.log(await open());
const killed = open();
Bun.WebView.closeAll();
console.log(await killed);
Bun.WebView.closeAll();`,
        6,
      );
      expect(out, log).toBe(
        [
          "Timed out starting the chrome browser after 1.5 s.",
          "Timed out starting the chrome browser after 1.5 s.",
        ].join("\n"),
      );
      expect(code, log).toBe(0);
    },
    browserTestMs,
  );

  test.skipIf(!slowChromeRuns)(
    "starts a new browser for the page right after one that the browser died on",
    async () => {
      const { code, out, log } = await withSlowChrome(
        `const { promise: loading, resolve } = Promise.withResolvers();
const server = Bun.serve({
  port: 0,
  fetch: (req) =>
    new URL(req.url).pathname === "/hang"
      ? (resolve(), new Promise(() => undefined))
      : new Response("<!doctype html><body>up</body>", { headers: { "content-type": "text/html" } }),
});
const open = (path) =>
  PreviewView.probe(\`http://localhost:\${server.port}\${path}\`, { engine: "chrome" }).then(
    (probe) => probe.text,
    (error) => error.message,
  );
const killed = open("/hang");
await loading;
Bun.WebView.closeAll();
console.error(await killed);
console.log(await open("/"));
server.stop(true);
Bun.WebView.closeAll();`,
        0,
      );
      expect(out, log).toBe("up");
      expect(code, log).toBe(0);
    },
    browserTestMs,
  );
});
