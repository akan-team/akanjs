import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { pushButtonsPlace } from "../common/pushButtonsPlace";
import { WebPushButtons } from "./webPushButtons";

const originals = { document: globalThis.document, caches: globalThis.caches };

describe("WebPushButtons", () => {
  const buttons = { chat: [{ id: "mute", title: { en: "Mute", ko: "알림 끄기" } }] } as const;
  const drawn = [{ name: "chat", buttons: [{ id: "mute", title: "알림 끄기" }] }];
  let stored: string | null = null;

  beforeEach(() => {
    stored = null;
    const cache = { match: async () => (stored === null ? undefined : new Response(stored)) };
    Object.assign(globalThis, {
      document: { documentElement: { lang: "ko" } },
      caches: { open: async () => await Promise.resolve(cache) },
    });
  });
  afterEach(() => void Object.assign(globalThis, originals));

  const workerThat = (answer: (port: MessagePort) => void) => {
    const asked: unknown[] = [];
    const postMessage = (message: unknown, [port]: [MessagePort]) => {
      asked.push(message);
      answer(port);
    };
    return { worker: { postMessage } as unknown as ServiceWorker, asked };
  };

  test("leaves the buttons with the worker, in the page's language, and hears what it draws", async () => {
    const { worker, asked } = workerThat((port) => port.postMessage(["buttons:chat"]));
    expect(await WebPushButtons.hold(worker, { buttons })).toEqual(["buttons:chat"]);
    expect(asked).toEqual([{ type: pushButtonsPlace.message, sets: drawn }]);
  });

  test("leaves with them where to tell a pressed one", async () => {
    const answers = { url: "https://app.example/api/notification/answerPush", notSent: "보내지 못함" };
    const { worker, asked } = workerThat((port) => port.postMessage(["answers", "buttons:chat"]));
    expect(await WebPushButtons.hold(worker, { buttons, answers })).toEqual(["answers", "buttons:chat"]);
    expect(asked).toEqual([{ type: pushButtonsPlace.message, sets: drawn, answers }]);
  });

  test("a worker of the app's own, or one from before the buttons, answers nothing and so draws none", async () => {
    const { worker } = workerThat(() => undefined);
    const waits = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => run()) as never);
    expect(await WebPushButtons.hold(worker, { buttons })).toEqual([]);
    waits.mockRestore();
    expect(await WebPushButtons.hold(null, { buttons })).toEqual([]);
    expect(await WebPushButtons.hold(worker, {})).toEqual([]);
  });

  test("a page in front draws the same buttons, and a push without a name none", async () => {
    stored = JSON.stringify(drawn);
    expect(await WebPushButtons.actionsOf("chat")).toEqual([{ action: "mute", title: "알림 끄기" }]);
    expect(await WebPushButtons.actionsOf("vote")).toEqual([]);
    expect(await WebPushButtons.actionsOf(undefined)).toEqual([]);
  });
});
