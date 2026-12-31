import { openBrowser } from "../../test/browserView.fixture";
import { leftPageSource } from "./leftPage";

const partNum = 24;
const turnNum = 16;
const told = process.argv.includes("told");
const isLoading = process.argv.includes("loading");
const tally = Promise.withResolvers<{ strangers: number; saved: number; errors: string[] }>();

//* The page counts by itself: it reloads while its modules are still being read, and looks at what the reload holds.
const counting = `
  var seen = JSON.parse(sessionStorage.seen || '{"turn":0,"isAgain":false,"strangers":0,"saved":0,"errors":[]}');
  var keep = function() { sessionStorage.seen = JSON.stringify(seen); };
  ["error", "unhandledrejection"].forEach(function(type) {
    self.addEventListener(type, function(e) {
      var held = JSON.parse(sessionStorage.seen || "{}");
      if (held.errors) held.errors.push(type + ": " + (e.message || e.reason));
      if (held.errors) sessionStorage.seen = JSON.stringify(held);
    });
  });
  if (seen.isAgain) {
    var saved = sessionStorage.saved;
    sessionStorage.removeItem("saved");
    setTimeout(function() {
      seen.errors = JSON.parse(sessionStorage.seen).errors;
      seen.saved += saved === "page" ? 1 : 0;
      seen.strangers += (self.made || []).some(function(made) { return !(made instanceof Object); }) ? 1 : 0;
      seen.isAgain = false;
      seen.turn += 1;
      keep();
      if (seen.turn < ${turnNum}) location.reload();
      else fetch("/tally", { method: "POST", body: JSON.stringify(seen) });
    }, 800);
  } else {
    seen.isAgain = true;
    keep();
    self.addEventListener("pagehide", function() { sessionStorage.saved = globalThis.document ? "page" : "nothing"; });
    setTimeout(function() { location.reload(); }, 40 + seen.turn * 30);
  }
`;
//* All parts at once and none `await`ed at the top of a module, as an app's build has them. One that is: a WebKit of
//* macOS 26 turns for good on it in a page it left.
const partOf = (at: number) => {
  if (at > 0)
    return "const until = Date.now() + 20; while (Date.now() < until); globalThis.location.href; (globalThis.made ??= []).push(new Object());";
  const parts = Array.from({ length: partNum }, (_, idx) => `import("/${idx + 1}.js")`);
  return `Promise.all([${parts.join(",")}]).then(() => (globalThis.made ??= []).push(new Object()));`;
};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/tally") {
      tally.resolve(await request.json());
      return new Response(null, { status: 204 });
    }
    if (pathname === "/late.png") {
      await Bun.sleep(3_000);
      return new Response(null, { status: 404 });
    }
    if (pathname === "/")
      return new Response(
        `<!doctype html><script>(function(){${told ? leftPageSource : ""}${counting}})();</script><body>page${isLoading ? '<img src="/late.png">' : ""}</body><script type="module" src="/0.js"></script>`,
        { headers: { "content-type": "text/html" } },
      );
    const at = Number.parseInt(pathname.slice(1), 10);
    return new Response(Number.isNaN(at) ? "" : partOf(at), {
      headers: { "content-type": "text/javascript", "cache-control": "max-age=60" },
    });
  },
});

const view = openBrowser({ width: 400, height: 300 });
try {
  //? The page reloads itself, at times before Chrome has said that it is open, and `navigate` then fails with this.
  view.navigate(server.url.href).catch((error: unknown) => {
    if (!String(error).includes("Inspected target navigated or closed")) tally.reject(error);
  });
  const { strangers, saved, errors } = await tally.promise;
  console.info(JSON.stringify({ strangers, saved, turnNum, errors: [...new Set(errors)] }));
} finally {
  view.close();
  await server.stop(true);
}
