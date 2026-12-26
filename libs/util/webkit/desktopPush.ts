import { getEnv } from "akanjs/base";
import { desktopPlatform } from "akanjs/client";
import { Logger } from "akanjs/common";

/** What push asks of a desktop app and of no phone: its background part fetches the messages from the server itself. */
export class DesktopPush {
  static async #load() {
    if (!desktopPlatform()) return null;
    try {
      const { push } = await import("akanjs/client/native/push");
      return push.isSupported("connect") ? push : null;
    } catch (error) {
      Logger.warn(`The native push plugin did not load, so push is off on this page: ${String(error)}`);
      return null;
    }
  }

  /** Called once the server has stored this desktop's token. */
  static async connect(userId: string) {
    const push = await DesktopPush.#load();
    const { serverHttpUri, wsPrefix } = getEnv();
    await push?.connect({ url: `${serverHttpUri.replace(/^http/, "ws")}${wsPrefix}`, userId });
  }

  /** A person signed out: the key this computer answered to goes, whether or not the server heard of it. */
  static async forget() {
    await (await DesktopPush.#load())?.unregister();
  }

  /** The server let this desktop's token go. */
  static onRevoked(listener: () => void) {
    let stop: (() => void) | null = null;
    let isLeft = false;
    void DesktopPush.#load().then((push) => {
      if (!isLeft && push) stop = push.listen("revoked", listener);
    });
    return () => {
      isLeft = true;
      stop?.();
    };
  }
}
