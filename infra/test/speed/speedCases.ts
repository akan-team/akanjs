import { SpeedServer } from "./SpeedServer";

export interface LoadShape {
  /** Requests, or messages published, in a second. They are due at fixed times, however long the answers take. */
  rate: number;
  /** Sent and counted, but not timed. */
  warmupMs: number;
  measureMs: number;
}

export interface RequestPlan extends LoadShape {
  kind: "request";
  url: string;
  headers: Record<string, string>;
}

export interface RoomPlan extends LoadShape {
  kind: "room";
  url: string;
  members: number;
}

export type LoadPlan = RequestPlan | RoomPlan;

export interface LoadSeen {
  /** Answers read whole, or messages that reached a member. */
  count: number;
  failed: number;
  p50: number;
  p99: number;
}

const browser = {
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  "accept-language": "en-US,en;q=0.9",
  "accept-encoding": "gzip, br",
  cookie: "theme=dark; locale=en",
};
const json = { ...browser, accept: "application/json" };
const html = { ...browser, accept: "text/html" };

type CaseOf = (origin: string, time: Pick<LoadShape, "warmupMs" | "measureMs">, memoId: string) => LoadPlan;

/** What `apps/minimal` answers. The process on the port answers the first itself, so it is what the load alone costs. */
export const speedCases = new Map<string, CaseOf>([
  [
    "nothing",
    (origin, time) => ({ ...time, kind: "request", url: `${origin}/_akan/bench/ping`, rate: 1000, headers: json }),
  ],
  ["json", (origin, time) => ({ ...time, kind: "request", url: `${origin}/api/benchPing`, rate: 1000, headers: json })],
  [
    "find",
    (origin, time, memoId) => ({
      ...time,
      kind: "request",
      url: `${origin}/api/memo/memo/${memoId}`,
      rate: 1000,
      headers: json,
    }),
  ],
  [
    "list",
    (origin, time) => ({
      ...time,
      kind: "request",
      url: `${origin}/api/memo/memoListInPublic?skip=0&limit=20`,
      rate: 300,
      headers: json,
    }),
  ],
  ["page", (origin, time) => ({ ...time, kind: "request", url: `${origin}/en/explore`, rate: 20, headers: html })],
  [
    "file",
    (origin, time) => ({
      ...time,
      kind: "request",
      url: `${origin}${SpeedServer.filePath}`,
      rate: 100,
      headers: browser,
    }),
  ],
  ["room", (origin, time) => ({ ...time, kind: "room", url: `${origin}/api/ws`, rate: 50, members: 40 })],
]);

/** The cases that read memos, which a server has to be given first. */
export const storedCases = new Set(["find", "list"]);
