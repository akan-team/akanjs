import { Logger } from "akanjs/common";

export interface LiveRoomLimitSetting {
  /**
   * Pubsub rooms one websocket may hold at once, live or not, past which a subscribe is refused; `false` lifts it. A
   * room asked for with more than 65,536 characters counts as one for each 65,536 of them, here and for its caller.
   */
  roomsPerSocket?: number | false;
  /** Rooms one caller (its account, else its address) may hold across its sockets in this server; `false` lifts it. */
  roomsPerCaller?: number | false;
  /**
   * Live rooms on one model in this server that every write evaluates (those no equality index files, and invalidating
   * ones), past which a new one is refused; indexed rooms never count. `false` lifts it.
   */
  roomsPerModel?: number | false;
}

type Env = Record<string, string | undefined>;

/** @internal */
export class LiveRoomLimit {
  //? A page holds one room per live slice and per feed it shows, so a socket nears this only by subscribing in a loop.
  static readonly defaultRoomsPerSocket = 256;
  //? 20 tabs of 20 rooms is 400; the rest leaves room for visitors sharing one address, and 25 callers per ceiling.
  static readonly defaultRoomsPerCaller = 2_000;
  //? Rooms no equality index files are evaluated on every write to their model: 50,000 cost about 25 ms per write.
  static readonly defaultRoomsPerModel = 50_000;
  static readonly #logger = new Logger("LiveRoomLimit");
  static readonly #envNames = {
    roomsPerSocket: "AKAN_LIVE_ROOMS_PER_SOCKET",
    roomsPerCaller: "AKAN_LIVE_ROOMS_PER_CALLER",
    roomsPerModel: "AKAN_LIVE_ROOMS_PER_MODEL",
  } as const;
  static #setting: LiveRoomLimitSetting = {};

  static configure(setting: LiveRoomLimitSetting) {
    LiveRoomLimit.#setting = { ...LiveRoomLimit.#setting, ...setting };
  }

  /** A positive count, or `off`/`0` to lift the limit; it wins over the code, so a deployment can raise it alone. */
  static applyEnv(env: Env = process.env) {
    for (const [field, name] of Object.entries(LiveRoomLimit.#envNames) as [keyof LiveRoomLimitSetting, string][]) {
      const raw = env[name]?.trim().toLowerCase();
      if (!raw) continue;
      if (raw === "off" || raw === "false" || raw === "0") LiveRoomLimit.#setting[field] = false;
      else if (/^\d+$/.test(raw)) LiveRoomLimit.#setting[field] = Number(raw);
      else LiveRoomLimit.#logger.warn(`${name}="${raw}" is not a positive count or "off"; it is ignored.`);
    }
  }

  static reset() {
    LiveRoomLimit.#setting = {};
  }

  static get roomsPerSocket(): number | null {
    return LiveRoomLimit.#resolve(LiveRoomLimit.#setting.roomsPerSocket, LiveRoomLimit.defaultRoomsPerSocket);
  }

  static get roomsPerCaller(): number | null {
    return LiveRoomLimit.#resolve(LiveRoomLimit.#setting.roomsPerCaller, LiveRoomLimit.defaultRoomsPerCaller);
  }

  static get roomsPerModel(): number | null {
    return LiveRoomLimit.#resolve(LiveRoomLimit.#setting.roomsPerModel, LiveRoomLimit.defaultRoomsPerModel);
  }

  static #resolve(value: number | false | undefined, fallback: number): number | null {
    if (value === false) return null;
    const count = Math.floor(Number(value ?? fallback));
    return count >= 1 ? count : fallback;
  }
}
