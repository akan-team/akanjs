import { websocketCredentialContract } from "akanjs/common";
import { AppWsData } from "./appWsData";
import { WsCredentialRevocation } from "./wsCredentialRevocation";

//? A setTimeout past 2^31-1 ms fires at once, so a later expiry re-arms at that horizon.
const MAX_TIMER_MS = 2 ** 31 - 1;
const RECHECK_MS = 60 * 60 * 1000;

export class WsCredentialExpiry {
  static readonly #timers = new WeakMap<Bun.ServerWebSocket<unknown>, ReturnType<typeof setTimeout>>();

  static watch(ws: Bun.ServerWebSocket<unknown>) {
    WsCredentialExpiry.unwatch(ws);
    const expiresAt = AppWsData.of(ws).credentialExpiresAt();
    //? A renewed credential has its rooms checked again; one that never expires would keep what it joined for good.
    if (expiresAt === null) {
      WsCredentialExpiry.#arm(
        ws,
        setInterval(() => void WsCredentialRevocation.recheckSocket(ws, { failOpen: true }), RECHECK_MS),
      );
      return;
    }
    const delay = expiresAt - Date.now();
    //? An expired credential reads as anonymous to the account middleware; closing on it would loop the reconnect.
    if (delay <= 0) return;
    const timer = setTimeout(
      () => {
        WsCredentialExpiry.#timers.delete(ws);
        if (delay > MAX_TIMER_MS) WsCredentialExpiry.watch(ws);
        else ws.close(websocketCredentialContract.expiredCode, websocketCredentialContract.expiredReason);
      },
      Math.min(delay, MAX_TIMER_MS),
    );
    WsCredentialExpiry.#arm(ws, timer);
  }

  static #arm(ws: Bun.ServerWebSocket<unknown>, timer: ReturnType<typeof setTimeout>) {
    timer.unref?.();
    WsCredentialExpiry.#timers.set(ws, timer);
  }

  static unwatch(ws: Bun.ServerWebSocket<unknown>) {
    const timer = WsCredentialExpiry.#timers.get(ws);
    if (timer) clearTimeout(timer);
    WsCredentialExpiry.#timers.delete(ws);
  }
}
