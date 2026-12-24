import { EventStream } from "akanjs/common";
import { StatusAccess } from "../ops/statusAccess";
import type { LogHub, LogHubEntry } from "./logHub";
import { LogQueryMatcher } from "./logQuery";
import { LogStdoutWriter } from "./logStdoutWriter";

interface ReplayFrame {
  message: object;
  id?: number;
}

// A resume past the ring gets an explicit gap event: a monitor would read a silent skip as a quiet interval.
// Never log from a stream: one logging its own subscriptions at the level it delivers would feed on itself.
export class LogStreamRoute {
  static readonly path = "/_akan/app/logs";
  static readonly retryMs = 2_000;
  static readonly heartbeatMs = 15_000;
  //? Live records past a resume's replay: the replay is queued before the reader takes a byte, so the bound grows by it.
  static readonly maxQueuedBytes = 4 * 1024 * 1024;
  static readonly maxDropped = 10_000;

  readonly #hub: () => LogHub | null;
  readonly #access: StatusAccess;
  #following = 0;

  constructor(hub: () => LogHub | null, token: string) {
    this.#hub = hub;
    this.#access = new StatusAccess({ tokens: [token] });
  }

  /** Without a token the route is not registered at all, rather than mounted to answer "forbidden". */
  static fromEnv(hub: () => LogHub | null): LogStreamRoute | null {
    const token = StatusAccess.tokenOf("AKAN_LOG_STREAM_TOKEN");
    return token ? new LogStreamRoute(hub, token) : null;
  }

  /** Open streams, which end only with their reader or this process. */
  get following(): number {
    return this.#following;
  }

  handle(req: Request, client?: string | null): Response {
    if (!this.#access.allows(req, client))
      return new Response("Unauthorized", { status: 401, headers: { "www-authenticate": "Bearer" } });
    const hub = this.#hub();
    if (!hub) return new Response("Log hub is not running", { status: 503 });
    const query = LogQueryMatcher.parse(new URL(req.url).searchParams);
    const lastEventId = req.headers.get("last-event-id")?.trim();
    const replay =
      lastEventId && /^\d+$/.test(lastEventId)
        ? LogStreamRoute.#replay(hub, new LogQueryMatcher(query), Number(lastEventId))
        : [];
    const replayBytes = replay.reduce((sum, { message }) => sum + Buffer.byteLength(JSON.stringify(message)) + 32, 0);
    let subscription: { unsubscribe(): void } | null = null;
    const stream = new EventStream(
      () => {
        this.#following -= 1;
        subscription?.unsubscribe();
        subscription = null;
      },
      {
        keepAliveMs: LogStreamRoute.heartbeatMs,
        keepAliveChunk: ": heartbeat\n\n",
        maxQueuedBytes: LogStreamRoute.maxQueuedBytes + replayBytes,
        maxDropped: LogStreamRoute.maxDropped,
      },
    );
    this.#following += 1;
    stream.retry(LogStreamRoute.retryMs);
    for (const { message, id } of replay) stream.write(message, id);
    subscription = hub.subscribe(query, (entry) => LogStreamRoute.#send(stream, entry));
    return stream.response();
  }

  static #replay(hub: LogHub, matcher: LogQueryMatcher, lastEventId: number): ReplayFrame[] {
    if (lastEventId > hub.seq)
      // The sequence restarted — a new process is answering — so nothing after that id can exist here.
      return [{ message: { type: "gap", reason: "sequence-reset", lastEventId, currentSeq: hub.seq } }];
    const { entries, gap } = hub.since(lastEventId);
    const frames: ReplayFrame[] = gap ? [{ message: { type: "gap", reason: "ring-buffer-evicted", ...gap } }] : [];
    for (const entry of entries)
      if (matcher.matches(entry.record)) frames.push({ message: LogStdoutWriter.json(entry), id: entry.seq });
    return frames;
  }

  static #send(stream: EventStream, entry: LogHubEntry) {
    stream.write(LogStdoutWriter.json(entry), entry.seq);
  }
}
