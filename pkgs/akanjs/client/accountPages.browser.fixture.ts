import path from "node:path";
import { readSessionToken } from "akanjs/common";
import { SessionCookie } from "akanjs/fetch";
import { CookieJar } from "../common/cookieJar";
import { signedInPeople } from "../common/signedInPeople";
import { openBrowser } from "../test/browserView.fixture";
import { until } from "../test/until";
import { signOutsKeyOf } from "./storageKeys";

const env = {
  AKAN_PUBLIC_APP_NAME: "accountPages",
  AKAN_PUBLIC_REPO_NAME: "accountPages",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_PUBLIC_ENV: "testing",
  AKAN_PUBLIC_OPERATION_MODE: "local",
  AKAN_PUBLIC_LOG_LEVEL: "error",
  AKAN_PUBLIC_RENDER_ENV: "ssr",
};
Object.assign(process.env, env);

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "accountPages.page.fixture.ts")],
  target: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const script = (await built.outputs[0]?.text()) ?? "";

const signOutsKey = signOutsKeyOf(env.AKAN_PUBLIC_APP_NAME);
let issued = 0;
const tokenOf = (id: string, claims: object = {}) => {
  issued += 1;
  const app = { appName: "accountPages", environment: "testing" };
  const payload = { ...app, jti: issued, exp: Date.now() / 1000 + 3_600, self: { id }, ...claims };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
};
const operator = { selfSid: "one", me: { id: "root" }, meSid: "two" };
//* Of what `libs/shared` mints: `sid` is the session renewed last, the user's or that of the admin beside them.
const sessions: Record<string, () => string> = {
  ann: () => tokenOf("ann", { selfSid: "one" }),
  operator: () => tokenOf("ann", { ...operator, sid: "one" }),
  operatorRenewed: () => tokenOf("ann", { ...operator, sid: "two" }),
};

let lastShown = "";
const server = Bun.serve({
  hostname: "localhost",
  port: Number(process.env.ACCOUNT_PAGES_PORT ?? 0),
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/shown") {
      lastShown = searchParams.get("at") ?? "";
      return new Response(null, { status: 204 });
    }
    const isKept = pathname.startsWith("/kept");
    const headers = new Headers({ "cache-control": `private, ${isKept ? "no-cache" : "no-store"}` });
    const as = searchParams.get("as");
    const given = as ? (sessions[as]?.() ?? tokenOf(as)) : undefined;
    //* `unread` leaves out the claims, as an app does that writes the session cookie by hand: no script reads the other.
    const issuedCookies = given ? SessionCookie.issue(given).slice(0, searchParams.has("unread") ? 1 : 2) : [];
    if (as !== null)
      for (const cookie of given ? issuedCookies : SessionCookie.expire()) headers.append("set-cookie", cookie);
    if (pathname === "/session") return new Response(null, { status: 204, headers });
    const jar = CookieJar.parse(request.headers.get("cookie"));
    if (pathname === "/__rsc") {
      headers.set("content-type", "text/x-component");
      return new Response("0:null\n", { headers });
    }
    headers.set("content-type", pathname === "/page.js" ? "text/javascript" : "text/html");
    if (pathname === "/page.js") {
      if (searchParams.has("slow")) await Bun.sleep(400);
      return new Response(script, { headers });
    }
    const render = searchParams.get("render") ?? env.AKAN_PUBLIC_RENDER_ENV;
    const sent = as === null ? readSessionToken(jar).token : given;
    const drawnFor = render === "ssr" ? signedInPeople(sent) || undefined : undefined;
    const values = {
      process: { env: { ...env, AKAN_PUBLIC_RENDER_ENV: render } },
      ...(drawnFor ? { __AKAN_DRAWN_FOR__: drawnFor, __AKAN_SIGN_OUTS__: Number(jar.read(signOutsKey).value) } : {}),
    };
    //* A page that hears `unload` is not kept as it was, so Back shows its document anew.
    const page = `<script>Object.assign(self, ${JSON.stringify(values)}); addEventListener("unload", () => 1)</script><script type="module" src="/page.js${searchParams.has("slow") ? "?slow" : ""}"></script>`;
    const body = pathname === "/elsewhere" ? "elsewhere" : pathname === "/tabs" ? "" : page;
    return new Response(`<!doctype html><html><body>${body}</body></html>`, { headers });
  },
});

const view = openBrowser({ width: 400, height: 400 });
const at = (href: string) => `http://localhost:${server.port}${href}`;
const settled = async (href: string) => {
  //* Not asked of the page: WebKit never answers what it was asked as a page went.
  await until(() => lastShown === href, 10_000, 5);
  await Bun.sleep(150);
  return (await view.evaluate("({ draws: accountPage.draws, heard: accountPage.heard })")) as {
    draws: number;
    heard: boolean[];
  };
};
const run = (code: string) => view.evaluate(`void setTimeout(async () => { ${code} })`);
const open = async (href: string) => {
  await view.navigate(at(href));
  return await settled(new URL(at(href)).pathname);
};

//* Two frames of a page are two tabs to each other: each hears what the other stores.
const openTabs = async (as: string, ...hrefs: string[]) => {
  await view.navigate(at(`/tabs?as=${as}`));
  const frames = hrefs.map((href) => `<iframe src="${href}"></iframe>`).join("");
  await view.evaluate(`document.body.innerHTML = ${JSON.stringify(frames)}`);
  const isOpen = `Array.from(frames, (frame) => !!frame.accountPage).every(Boolean)`;
  await until(() => view.evaluate(`frames.length === ${hrefs.length} && ${isOpen}`), 10_000, 5);
};

const times = Number(process.env.ACCOUNT_PAGES_TIMES ?? 12);
const drawsOver = async (visit: (time: number) => Promise<{ draws: number }>) => {
  let draws = 0;
  for (let time = 0; time < times; time += 1) draws += (await visit(time)).draws;
  return draws;
};

const signInFrom = (frame: number, as: string) =>
  view.evaluate(`void (async () => { await fetch("/session?as=${as}"); frames[${frame}].accountPage.setAuth({}); })()`);

/** Somebody whom scripts read signs out, then `as` signs in with a cookie that no script reads and goes on. */
const signInUnread = (as: string) =>
  drawsOver(async (time) => {
    await open(`/account?as=person${time}`);
    await run(`await fetch("/session?as="); accountPage.resetAuth(); location.href = "/home"`);
    await settled("/home");
    let draws = 0;
    for (const href of [`/in?as=${as}${time}&unread`, "/one", "/two"]) draws += (await open(href)).draws;
    return { draws };
  });

const plans: Record<string, () => Promise<number>> = {
  samePersonUnread: () => signInUnread("person"),
  anotherPersonUnread: () => signInUnread("other"),
  //* The server signs the person out and sends them on to a page that knew nobody and signs out once more.
  backAfterSignOutByRedirect: () =>
    drawsOver(async (time) => {
      await open(`/list?as=former${time}`);
      await open(`/kept${time}`);
      await open("/out?as=");
      await view.evaluate("accountPage.resetAuth()");
      await run("history.back()");
      return await settled(`/kept${time}`);
    }),
  signedInElsewhereWhileLoading: async () => {
    await openTabs("ann", "/first", "/second");
    return await drawsOver(async (time) => {
      await view.evaluate(`frames[1].location.href = "/slow${time}?slow"`);
      const isAt = `frames[1].location.pathname === "/slow${time}"`;
      await until(() => view.evaluate(isAt), 10_000, 5);
      await signInFrom(0, `person${time}`);
      await until(() => view.evaluate(`${isAt} && !!frames[1].accountPage`), 10_000, 5);
      await Bun.sleep(150);
      return { draws: (await view.evaluate(`frames[1].accountPage.draws`)) as number };
    });
  },
  backToFormerPage: () =>
    drawsOver(async (time) => {
      await open(`/list?as=former${time}`);
      await open(`/kept${time}`);
      await run(`await fetch("/session?as=next${time}"); accountPage.setAuth({}); location.href = "/list"`);
      await settled("/list");
      await run("history.back()");
      return await settled(`/kept${time}`);
    }),
  signInThenLoad: () =>
    drawsOver(async (time) => {
      await open("/signin");
      await run(`await fetch("/session?as=person${time}"); accountPage.setAuth({}); location.href = "/home"`);
      return await settled("/home");
    }),
  signOutThenLoad: () =>
    drawsOver(async (time) => {
      await open(`/account?as=person${time}`);
      await run(`await fetch("/session?as="); accountPage.resetAuth(); location.href = "/home"`);
      return await settled("/home");
    }),
  backToPushedPage: async () => {
    await open("/list?as=ann");
    await view.evaluate("accountPage.setAuth({})");
    return await drawsOver(async () => {
      await open("/list");
      await view.evaluate(`accountPage.push("/item")`);
      await view.navigate(at("/elsewhere"));
      await run("history.back()");
      return await settled("/item");
    });
  },
  //* A page that no server drew keeps a session of its own, beside the cookies of the other tabs.
  clientRenderedSignIn: async () => {
    await openTabs("ann", "/first", "/second?render=csr");
    return await drawsOver(async (time) => {
      const before = (await view.evaluate(`frames[0].accountPage.draws`)) as number;
      await view.evaluate(`frames[1].accountPage.setAuth({ jwt: ${JSON.stringify(tokenOf(`person${time}`))} })`);
      await Bun.sleep(150);
      return { draws: ((await view.evaluate(`frames[0].accountPage.draws`)) as number) - before };
    });
  },
  //* How often a tab that stands open goes on showing somebody who was signed in, and out again, by redirects elsewhere.
  signedInAndOutByRedirect: async () => {
    await openTabs("", "/first", "/second");
    return await drawsOver(async (time) => {
      for (const [frame, href] of [
        [0, `/open${time}`],
        [1, `/in${time}?as=person${time}`],
        [1, `/out${time}?as=`],
      ] as const) {
        await view.evaluate(`frames[${frame}].location.href = ${JSON.stringify(href)}`);
        const isAt = `frames[${frame}].location.pathname === ${JSON.stringify(href.split("?")[0])}`;
        await until(() => view.evaluate(`${isAt} && !!frames[${frame}].accountPage`), 10_000, 5);
        await Bun.sleep(150);
      }
      return { draws: (await view.evaluate("frames[0].accountPage.shows")) === null ? 0 : 1 };
    });
  },
  operatorRenewed: async () => {
    await openTabs("operator", "/first", "/second");
    return await drawsOver(async (time) => {
      const before = (await view.evaluate(`frames[0].accountPage.draws`)) as number;
      await view.evaluate(`frames[1].location.href = "/next${time}?as=${time % 2 ? "operator" : "operatorRenewed"}"`);
      const isOpen = `frames[1].location.pathname === "/next${time}" && !!frames[1].accountPage`;
      await until(() => view.evaluate(isOpen), 10_000, 5);
      await Bun.sleep(150);
      return { draws: ((await view.evaluate(`frames[0].accountPage.draws`)) as number) - before };
    });
  },
};

try {
  const draws: Record<string, number> = {};
  for (const [name, plan] of Object.entries(plans)) draws[name] = await plan();
  process.stdout.write(`${JSON.stringify(draws)}\n`);
} finally {
  view.close();
  server.stop(true);
}
