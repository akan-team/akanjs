import { decodeJwtPayload, isRecord, Logger, websocketAuthContract, websocketCredentialContract } from "akanjs/common";
import type { WebsocketAdaptor, WsCredentialClaims } from "akanjs/service";
import { OutlivingWork } from "../../service/outlivingWork";
import type { RoomLook } from "../../signal/signalContext";
import { AppWsData } from "./appWsData";

/** Authorizes the rooms of a socket again and answers the ones it lost. */
export type WsRoomRecheck = (option?: RoomLook) => Promise<string[]>;

export class WsCredentialRevocation {
  static readonly #logger = new Logger("WsCredentialRevocation");
  static readonly #socketsAtOnce = 64;
  static readonly #sockets = new Map<Bun.ServerWebSocket<unknown>, WsRoomRecheck | undefined>();
  static #websocket: WebsocketAdaptor | null = null;

  static use(websocket: WebsocketAdaptor) {
    WsCredentialRevocation.#websocket = websocket;
    websocket.onRevocation?.((claims, option) => {
      if (option?.recheck) WsCredentialRevocation.#recheckMatching(claims);
      else WsCredentialRevocation.#closeMatching(claims);
    });
  }

  static track(ws: Bun.ServerWebSocket<unknown>, recheck?: WsRoomRecheck) {
    WsCredentialRevocation.#sockets.set(ws, recheck);
  }

  static untrack(ws: Bun.ServerWebSocket<unknown>) {
    WsCredentialRevocation.#sockets.delete(ws);
  }

  /**
   * Closes, on every server of the app, each socket whose credential carries one of the values under one of the
   * claims, with the code a client renews and reconnects on. Its frames already answer to the account middleware;
   * what this ends is the broadcasts to the rooms it joined before. A credential that is no JWT has one claim,
   * `sha256`: the hex SHA-256 of its text, so an app that stores only the hash of a device's key can name its socket.
   */
  static revoke(claims: WsCredentialClaims) {
    if (!WsCredentialRevocation.#namesAny(claims)) return;
    WsCredentialRevocation.#closeMatching(claims);
    WsCredentialRevocation.#websocket?.publishRevocation?.(claims);
  }

  /**
   * Runs the guards of every joined room again, and the query of a live one, on every server of the app, for each
   * socket whose credential carries one of the values under one of the claims. A room now refused is dropped, and a
   * live one whose query is another by now is joined anew; the sockets stay open. Call it after the write that takes
   * a right away, such as leaving a team. A dotted claim reads a nested one: `"self.id"`.
   */
  static recheckRooms(claims: WsCredentialClaims) {
    if (!WsCredentialRevocation.#namesAny(claims)) return;
    WsCredentialRevocation.#recheckMatching(claims);
    WsCredentialRevocation.#websocket?.publishRevocation?.(claims, { recheck: true });
  }

  static async recheckSocket(ws: Bun.ServerWebSocket<unknown>, option?: RoomLook) {
    try {
      const revokedRooms = (await WsCredentialRevocation.#sockets.get(ws)?.(option)) ?? [];
      if (revokedRooms.length && WsCredentialRevocation.#sockets.has(ws))
        ws.send(JSON.stringify(websocketAuthContract.makeAck(revokedRooms)));
    } catch (error) {
      WsCredentialRevocation.#logger.warn(`Rooms of a socket could not be checked again: ${String(error)}`);
    }
  }

  static #namesAny(claims: WsCredentialClaims) {
    return Object.values(claims).some((values) => values.length);
  }

  static #closeMatching(claims: WsCredentialClaims) {
    for (const ws of WsCredentialRevocation.#matching(claims))
      ws.close(websocketCredentialContract.expiredCode, websocketCredentialContract.revokedReason);
  }

  static #recheckMatching(claims: WsCredentialClaims) {
    const sockets = WsCredentialRevocation.#matching(claims).values();
    const lookInTurn = async () => {
      for (const ws of sockets) await WsCredentialRevocation.recheckSocket(ws, { rebuild: true });
    };
    //? A look refused with the caller's transaction, once that is undone, would take the room for one no longer allowed.
    OutlivingWork.run(() => {
      for (let lane = 0; lane < WsCredentialRevocation.#socketsAtOnce; lane++) void lookInTurn();
    });
  }

  //? Read unverified: a forged token's claims can only close, or check again, the socket that presents it.
  static #matching(claims: WsCredentialClaims) {
    const wanted = Object.entries(claims).map(([claim, values]) => [claim, new Set(values)] as const);
    return [...WsCredentialRevocation.#sockets.keys()].filter((ws) => {
      const token = AppWsData.of(ws).credentialToken();
      const held = token ? WsCredentialRevocation.#claimsOf(token) : null;
      return !!held && wanted.some(([claim, values]) => WsCredentialRevocation.#carries(held, claim, values));
    });
  }

  static #carries(payload: Record<string, unknown>, claim: string, values: Set<string>) {
    const value = Object.hasOwn(payload, claim)
      ? payload[claim]
      : claim
          .split(".")
          .reduce<unknown>(
            (nested, key) =>
              nested && typeof nested === "object" && Object.hasOwn(nested, key)
                ? (nested as Record<string, unknown>)[key]
                : undefined,
            payload,
          );
    return typeof value === "string" && values.has(value);
  }

  static #claimsOf(token: string): Record<string, unknown> {
    return (
      WsCredentialRevocation.#payloadOf(token) ?? {
        sha256: new Bun.CryptoHasher("sha256").update(token).digest("hex"),
      }
    );
  }

  static #payloadOf(token: string): Record<string, unknown> | null {
    try {
      const payload = decodeJwtPayload<unknown>(token);
      return isRecord(payload) ? payload : null;
    } catch {
      return null;
    }
  }
}
