import "../test/registerDom";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import type { IncomingItem } from "akanjs/client/native/incoming";
import { configureTestEnv } from "akanjs/test";
import { until } from "akanjs/test/until";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server.browser";
import { announceAuth } from "../client/cookie";
import * as sessionIdentity from "../client/sessionIdentity";
import { type UseIncoming, useIncoming } from "./useIncoming";

configureTestEnv();

const session = { owner: "anon" };
mock.module("../client/sessionIdentity", () => ({ ...sessionIdentity, sessionOwner: () => session.owner }));
const signIn = (owner: string) => {
  session.owner = owner;
  announceAuth();
};

let host: MockHost | null = null;
let root: Root | null = null;
let shown: UseIncoming | null = null;

const Inbox = () => {
  shown = useIncoming();
  return (
    <p>
      {shown.ready ? "ready" : "reading"} {shown.items.map(({ id }) => id).join()} {shown.receiving}
    </p>
  );
};

const reads = (text: string) =>
  until(async () => {
    await act(async () => await Promise.resolve());
    return document.body.textContent === text;
  });
const draw = async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root?.render(<Inbox />));
};

const item = (id: string): IncomingItem => ({ id, kind: "share", at: 1, text: id, files: [], skipped: [] });

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  session.owner = "anon";
  host?.uninstall();
  host = null;
});

describe("useIncoming", () => {
  test("lists what is there, follows what arrives, and removes what is done", async () => {
    const inbox = { items: [item("one")], receiving: 1 };
    host = installMockHost({
      platform: "android",
      plugins: {
        incoming: {
          methods: {
            list: () => ({ ...inbox }),
            done: ({ id }: { id: string }) => {
              inbox.items = inbox.items.filter((kept) => kept.id !== id);
              host?.emit("incoming", "changed", {});
            },
          },
          events: ["changed"],
        },
      },
    });
    await draw();
    await reads("ready one 1");
    await until(() => host?.subscriptions("incoming", "changed") === 1);
    Object.assign(inbox, { items: [item("one"), item("two")], receiving: 0 });
    host.emit("incoming", "changed", {});
    await reads("ready one,two 0");
    await act(async () => await shown?.done("one"));
    await reads("ready two 0");
  });

  test("a browser lists what the server's page left there", async () => {
    host = installMockHost({ platform: "web" });
    localStorage.setItem("akan:incoming", JSON.stringify([{ id: "one", at: Date.now(), text: "x" }]));
    await draw();
    await reads("ready one 0");
  });

  test("a browser's inbox is told who is signed in while a page shows it", async () => {
    host = installMockHost({ platform: "web" });
    const keep = (id: string) =>
      localStorage.setItem("akan:incoming", JSON.stringify([{ id, at: Date.now(), text: "x" }]));
    keep("one");
    await draw();
    await reads("ready one 0");
    signIn("ann");
    const claimed = () => !!localStorage.getItem("akan:incoming")?.includes('"account":"ann"');
    await act(async () => void (await until(claimed)));
    signIn("ben");
    await reads("ready  0");
    signIn("ann");
    await reads("ready one 0");
    await act(async () => root?.unmount());
    keep("two");
    signIn("ben");
    await Bun.sleep(5);
    expect(localStorage.getItem("akan:incoming")).not.toContain("account");
  });

  test("where no app can send anything it is ready and empty, and on the server it is not ready yet", async () => {
    host = installMockHost({ platform: "macos" });
    await draw();
    await reads("ready  0");
    expect(renderToString(<Inbox />).replaceAll("<!-- -->", "")).toBe("<p>reading  0</p>");
  });
});
