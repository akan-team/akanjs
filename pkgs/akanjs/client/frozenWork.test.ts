import "../test/registerDom";
import { afterEach, expect, test } from "bun:test";
import { FrozenWork } from "./frozenWork";

const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0";
const chrome = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36";

/** A scheduler as React's is: it posts to itself for its next turn, and never while it waits for one. */
class Loop {
  readonly drawn: string[] = [];
  readonly #due: string[] = [];
  readonly #channel = new MessageChannel();
  #isWaiting = false;

  constructor() {
    this.#channel.port1.onmessage = () => {
      if (!this.#isWaiting) return;
      this.#isWaiting = false;
      this.drawn.push(...this.#due.splice(0));
    };
  }

  schedule(work: string) {
    this.#due.push(work);
    if (this.#isWaiting) return;
    this.#isWaiting = true;
    this.#channel.port2.postMessage(null);
  }

  close() {
    this.#channel.port1.close();
  }
}

const domPort = globalThis.MessagePort;
//? The stand-in for a window has a `MessagePort` of its own, which is not the class of a channel's ports.
const channelPort = Object.getPrototypeOf(new MessageChannel().port2).constructor as typeof MessagePort;
const { postMessage } = channelPort.prototype;
let isPutAway = false;
const openIn = (userAgent: string) => {
  globalThis.MessagePort = channelPort;
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
  MessagePort.prototype.postMessage = function (this: MessagePort, ...sent: [message: unknown, options?: object]) {
    if (!isPutAway) Reflect.apply(postMessage, this, sent);
  };
};
const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));

afterEach(() => {
  channelPort.prototype.postMessage = postMessage;
  globalThis.MessagePort = domPort;
  Reflect.deleteProperty(navigator, "userAgent");
  isPutAway = false;
});

test("a page Firefox gives back draws what was due as it was put away, and all that follows", async () => {
  openIn(firefox);
  FrozenWork.watch();
  const loop = new Loop();
  loop.schedule("before");
  await Bun.sleep(10);
  isPutAway = true;
  loop.schedule("as it is left");
  isPutAway = false;
  show(true);
  await Bun.sleep(10);
  loop.schedule("later");
  await Bun.sleep(10);
  loop.close();
  expect(loop.drawn).toEqual(["before", "as it is left", "later"]);
});

test("a browser that keeps its messages keeps its own postMessage", () => {
  openIn(chrome);
  const own = MessagePort.prototype.postMessage;
  FrozenWork.watch();
  expect(MessagePort.prototype.postMessage).toBe(own);
});
