import type { PushDrawnSet, PushRegisterOptions } from "akanjs/client/native/push";
import { pushButtonsPlace } from "../common/pushButtonsPlace";

/** The buttons of a browser's pushes: the page leaves them where the service worker finds them as it draws one. */
export class WebPushButtons {
  static readonly #answerMs = 1_000;

  /** What the worker says it draws. One the app wrote itself, or one from before the buttons, says nothing. */
  static async hold(worker: ServiceWorker | null, { buttons, answers }: PushRegisterOptions): Promise<string[]> {
    if (!worker || !buttons) return [];
    const { pushDrawnSets } = await import("akanjs/client/native/push");
    const sets = pushDrawnSets(buttons, document.documentElement.lang);
    const { port1, port2 } = new MessageChannel();
    try {
      return await new Promise<string[]>((resolve) => {
        port1.onmessage = ({ data }) => resolve(Array.isArray(data) ? data : []);
        setTimeout(() => resolve([]), WebPushButtons.#answerMs);
        worker.postMessage({ type: pushButtonsPlace.message, sets, answers }, [port2]);
      });
    } finally {
      port1.close();
    }
  }

  static async actionsOf(name: string | undefined) {
    if (!name) return [];
    const stored = await (await caches.open(pushButtonsPlace.cache)).match(pushButtonsPlace.path);
    const sets = stored ? ((await stored.json()) as PushDrawnSet[]) : [];
    return (sets.find((set) => set.name === name)?.buttons ?? []).map(({ id, title }) => ({ action: id, title }));
  }
}
