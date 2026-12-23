import { AbortSignals } from "akanjs/common";
import { restoreRemoteError } from "akanjs/fetch";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("droppedaction");

class DroppedActionStore extends store("droppedAction" as const, () => ({ toasts: [] as string[] })) {
  static silent = ["refreshQuietly"] satisfies (keyof DroppedActionStore)[];
  showMessage({ key }: { key: string }) {
    this.set({ toasts: [...this.get().toasts, key] });
  }
  async refreshQuietly() {
    throw new Error("silent failure");
  }
  async signin() {
    throw restoreRemoteError({ error: "droppedAction.error.wrongPassword" }, 401);
  }
  async waitOn(signal: AbortSignal) {
    await AbortSignals.race(new Promise<never>(() => undefined), signal);
  }
  async breakDown() {
    throw new TypeError("a bug in the action");
  }
}
StoreRegistry.register(DroppedActionStore);
const instance = new StoreInstance(StoreRegistry.merge("droppedActionRoot", DroppedActionStore));

const unhandled: string[] = [];
process.on("unhandledRejection", (reason) => unhandled.push(String(reason)));

const left = new AbortController();
void instance.do.refreshQuietly();
void instance.do.signin();
void instance.do.waitOn(left.signal);
void instance.do.breakDown();
left.abort();
await Bun.sleep(20);
process.stdout.write(`\n${JSON.stringify({ unhandled, toasts: instance.get().toasts })}`);
