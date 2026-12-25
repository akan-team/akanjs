import { createHmac, randomBytes } from "node:crypto";
import { Logger, type LoggerSink } from "akanjs/common";
import type { ErrorReportContext } from "akanjs/signal";

import { FaultText } from "./faultText";

export const pageFaultKinds = ["error", "rejection", "caught", "blank", "stalled", "chunk", "circle"] as const;
export const serverFaultKinds = ["call", "render", "process", "log", "answer", "again"] as const;
export type FaultKindName = (typeof pageFaultKinds)[number] | (typeof serverFaultKinds)[number];

export interface FaultFact {
  kind: FaultKindName;
  name?: unknown;
  message?: unknown;
  place?: unknown;
  code?: unknown;
  num?: number;
}

export interface FaultFrom {
  sender?: string | null;
  platform?: string;
  build?: string;
  isStranger?: boolean;
}

export interface FaultTally {
  key: string;
  kind: FaultKindName;
  name: string;
  message: string;
  place: string;
  frames: string[];
  num: number;
  senders: string[];
  platforms: string[];
  builds: { build: string; num: number }[];
}

interface HeldTally extends Omit<FaultTally, "senders" | "platforms" | "builds"> {
  senders: Set<string>;
  platforms: Set<string>;
  builds: Map<string, number>;
}

interface SenderShare {
  hour: number;
  nums: Map<string, number>;
}

//* Gathers a server's faults and the ones its pages tell of, one tally a cause, in memory until the app drains it. A page's report is a stranger's: every field is cut to a known shape, and one sender may name only a few causes an hour, so none fills the shelf or speaks for many.
export class FaultIntake {
  static readonly shared = new FaultIntake();
  static readonly causesHeld = { page: 200, server: 100 } as const;
  static readonly causesPerSender = 10;
  static readonly numPerSender = 2_000;
  static readonly numPerFact = 1_000;
  static readonly sendersHeld = 50;
  static readonly buildsHeld = 5;
  static readonly platformsHeld = 10;
  static readonly #sharesHeld = 5_000;
  static readonly #hourMs = 3_600_000;
  static readonly #placeless: readonly FaultKindName[] = ["circle", "chunk"];
  static readonly #callShape = /^\/[\w:/-]{1,130}$/;
  static readonly #loggerShape = /^[\w.$-]{1,60}$/;
  static readonly #fromShape = /^[\w.:+@/-]{1,80}$/;
  //? The framework hands these to the reporter as errors, so their lines would count each of them twice.
  static readonly #reportedLine = /^(?:Uncaught exception:|Unhandled rejection:|\[SSR\] )/;
  //? An ended session refuses what its page was reading, and an error the page's renderer forwards has lost its status.
  static readonly #signedOut = /^\w+\.error\.noAuthenticationAccount$/;
  readonly #tallies = new Map<string, HeldTally>();
  readonly #shares = new Map<string, SenderShare>();
  #secret: string | Buffer = randomBytes(32);

  //? Without it a restart would make one person look like a second one.
  sealWith(secret: string) {
    this.#secret = secret;
  }

  note(fact: FaultFact, { sender, ...from }: FaultFrom, now = Date.now()) {
    if (typeof fact.message === "string" && FaultIntake.#signedOut.test(fact.message)) return false;
    const isPage = FaultIntake.isPageKind(fact.kind);
    const isStranger = from.isStranger ?? isPage;
    const name = fact.kind === "circle" || !fact.name ? "" : FaultText.nameOf(fact.name);
    const message = fact.kind === "circle" ? FaultIntake.#callOf(fact.message) : FaultText.messageOf(fact.message);
    if (fact.kind === "circle" && !message) return false;
    const place = FaultText.placeOf(fact.place);
    const frames = FaultText.framesOf(fact.code);
    const key = FaultIntake.#keyOf(
      fact.kind,
      name,
      message,
      FaultIntake.#placeless.includes(fact.kind) ? "" : place,
      isPage ? "" : FaultText.functionOf(frames[0]),
    );
    const asked = Math.min(Math.max(Math.floor(fact.num ?? 1) || 1, 1), FaultIntake.numPerFact);
    const num = isStranger ? this.#shareOf(sender || "unknown", key, asked, now) : asked;
    if (!num) return false;
    const held = this.#tallies.get(key) ?? this.#open({ key, kind: fact.kind, name, message, place, frames, num: 0 });
    if (!held) return false;
    held.num += num;
    if (place) held.place = place;
    if (frames.length) held.frames = frames;
    if (sender && held.senders.size < FaultIntake.sendersHeld) held.senders.add(this.#seal(key, sender));
    const [platform, build] = [FaultIntake.#fromOf(from.platform ?? "server"), FaultIntake.#fromOf(from.build ?? "")];
    if (platform && held.platforms.size < FaultIntake.platformsHeld) held.platforms.add(platform);
    if (build && (held.builds.has(build) || held.builds.size < FaultIntake.buildsHeld))
      held.builds.set(build, (held.builds.get(build) ?? 0) + num);
    return true;
  }

  noteError(error: Error, { source, endpoint, routeId, accountId }: ErrorReportContext, build = "") {
    if (source === "client") return false;
    const kind = source === "server" ? "call" : source;
    const { name, message, stack } = error;
    return this.note({ kind, name, message, place: endpoint ?? routeId, code: stack }, { sender: accountId, build });
  }

  //? Bun writes a stack only when asked, so the line's own place in the code is read here, while its writer is still on it.
  listen(ignoredLoggers: readonly string[], buildOf: () => string) {
    const sink: LoggerSink = ({ record }) => {
      if (typeof record.attrs?.status === "number" || ignoredLoggers.includes(record.name)) return;
      if (FaultIntake.#reportedLine.test(record.message)) return;
      const line: { stack?: string } = {};
      Error.captureStackTrace(line);
      const frames = FaultText.framesOf(line.stack, 9);
      const calledAt = frames.findIndex((frame) => FaultText.functionOf(frame) === "error");
      const code = calledAt < 0 ? "" : frames.slice(calledAt + 1, calledAt + 1 + FaultText.maxFrames).join("\n");
      const place = FaultIntake.#loggerShape.test(record.name) ? record.name : "";
      this.note({ kind: "log", message: record.message, place, code }, { build: buildOf() });
    };
    return Logger.addSink(sink, { minLevel: "error" });
  }

  get heldKeys() {
    return [...this.#tallies.keys()];
  }

  drain(keys = this.heldKeys): FaultTally[] {
    return keys.flatMap((key) => {
      const held = this.#tallies.get(key);
      if (!held) return [];
      this.#tallies.delete(key);
      const builds = [...held.builds].map(([build, num]) => ({ build, num }));
      return [{ ...held, senders: [...held.senders], platforms: [...held.platforms], builds }];
    });
  }

  static isPageKind(kind: string) {
    return (pageFaultKinds as readonly string[]).includes(kind);
  }

  #open(tally: Omit<HeldTally, "senders" | "platforms" | "builds">) {
    const isPage = FaultIntake.isPageKind(tally.kind);
    const heldNum = [...this.#tallies.values()].filter(({ kind }) => FaultIntake.isPageKind(kind) === isPage).length;
    if (heldNum >= FaultIntake.causesHeld[isPage ? "page" : "server"]) return null;
    const held: HeldTally = { ...tally, senders: new Set(), platforms: new Set(), builds: new Map() };
    this.#tallies.set(tally.key, held);
    return held;
  }

  #shareOf(sender: string, key: string, asked: number, now: number) {
    const hour = Math.floor(now / FaultIntake.#hourMs);
    const known = this.#shares.get(sender);
    const share = known?.hour === hour ? known : { hour, nums: new Map<string, number>() };
    this.#shares.delete(sender);
    this.#shares.set(sender, share);
    if (this.#shares.size > FaultIntake.#sharesHeld) {
      const [oldest] = this.#shares.keys();
      if (oldest !== undefined) this.#shares.delete(oldest);
    }
    const taken = share.nums.get(key);
    if (taken === undefined && share.nums.size >= FaultIntake.causesPerSender) return 0;
    const num = Math.min(asked, FaultIntake.numPerSender - (taken ?? 0));
    share.nums.set(key, (taken ?? 0) + num);
    return num;
  }

  //? The cause is sealed in with the sender, so one person cannot be followed from fault to fault.
  #seal(key: string, sender: string) {
    return createHmac("sha256", this.#secret).update(`fault\n${key}\n${sender}`).digest("base64url").slice(0, 10);
  }

  static #keyOf(...parts: string[]) {
    return new Bun.CryptoHasher("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
  }

  static #fromOf(text: string) {
    return FaultIntake.#fromShape.test(text) ? text : "";
  }

  static #callOf(message: unknown) {
    return typeof message === "string" && FaultIntake.#callShape.test(message) ? message : "";
  }
}
