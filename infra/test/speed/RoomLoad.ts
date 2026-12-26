import { PacedClock } from "./PacedClock";
import type { LoadSeen, RoomPlan } from "./speedCases";

interface Frame {
  type?: string;
  data?: { seq?: number };
}

/** One socket publishes to a room, and the others say when each message reached them. */
export class RoomLoad {
  static readonly #room = "speed";
  static readonly #joinMs = 10_000;
  static readonly #lastMs = 2_000;

  static async run({ url, members, ...shape }: RoomPlan): Promise<LoadSeen> {
    const address = url.replace(/^http/, "ws");
    const latencies: number[] = [];
    const dueOf = new Map<number, number>();
    const joined = new Set<number>();
    let count = 0;
    const publisher = await RoomLoad.#open(address);
    for (let member = 0; member < members; member += 1) {
      const socket = await RoomLoad.#open(address);
      socket.addEventListener("message", ({ data }) => {
        const frame = JSON.parse(String(data)) as Frame;
        if (frame.type !== "pub") return;
        joined.add(member);
        if (!frame.data?.seq) return;
        count += 1;
        const due = dueOf.get(frame.data.seq);
        if (due !== undefined) latencies.push(performance.now() - due);
      });
      socket.send(JSON.stringify({ key: "benchFanout", data: [RoomLoad.#room], subscribe: true }));
    }
    const publish = (seq: number) =>
      publisher.send(JSON.stringify({ key: "benchPublish", data: [RoomLoad.#room, seq, Math.round(Date.now())] }));
    for (const from = performance.now(); joined.size < members; await Bun.sleep(50)) {
      if (performance.now() - from > RoomLoad.#joinMs) throw new Error(`${joined.size} of ${members} joined the room`);
      publish(0);
    }
    let published = 0;
    await PacedClock.run(shape, (due, isMeasured) => {
      published += 1;
      if (isMeasured) dueOf.set(published, due);
      publish(published);
    });
    for (const from = performance.now(); count < published * members; await Bun.sleep(10))
      if (performance.now() - from > RoomLoad.#lastMs) break;
    return { count, failed: published * members - count, ...PacedClock.percentiles(latencies) };
  }

  static async #open(address: string) {
    const socket = new WebSocket(address);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error(`no socket at ${address}`)), { once: true });
    });
    return socket;
  }
}
