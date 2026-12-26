import path from "node:path";
import { lib as shared } from "@libs/shared/server";
import { lib as util } from "@libs/util/server";
import { type BackendEnv, ByteStream, Int } from "akanjs/base";
import { AkanLib, AkanOption, AkanServer } from "akanjs/server";
import { adapt, type LlmAdaptor, LlmAdaptorRole, serve, ServiceModel } from "akanjs/service";
import { endpoint, internal, Public, serverSignal, SignalRegistry } from "akanjs/signal";

/** Started on its own by the soak: the signals of `libs/shared` on SQLite, and one endpoint per thing a server keeps. */
class SoakService extends serve("soak" as const, ({ signal }) => ({
  soakSignal: signal<{ soakJob: (n: number) => Promise<unknown> }>(),
})) {}
const soakSrv = ServiceModel.from(SoakService);

class SoakLlm extends adapt("soakLlm", () => ({})) implements LlmAdaptor {
  async chat(_request: unknown, onDelta?: (delta: string) => void, signal?: AbortSignal) {
    for (let idx = 0; idx < 10 && !signal?.aborted; idx += 1) {
      onDelta?.(`word ${idx} `);
      await Bun.sleep(2);
    }
    return { text: "said", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 } } as never;
  }
}

class SoakInternal extends internal(soakSrv, (builder) => ({
  soakJob: builder
    .process(Boolean, { concurrency: 4 })
    .msg("n", Int)
    .exec((n) => {
      if (n % 2) throw new Error(`soak job ${n}`);
      return true;
    }),
  soakTick: builder.interval(5).exec(() => undefined),
  soakCron: builder.cron("* * * * *").exec(() => undefined),
})) {}

const guards = [Public];
class SoakEndpoint extends endpoint(soakSrv, (builder) => ({
  soakPing: builder.query(Boolean, { guards }).exec(() => true),
  soakKept: builder
    .query(String, { guards, cache: 60_000 })
    .param("text", String)
    .exec((text) => text),
  soakShared: builder
    .query(String, { guards, cache: 1 })
    .param("text", String)
    .exec(async (text) => {
      await Bun.sleep(1);
      return text;
    }),
  soakLimited: builder.query(Boolean, { guards, rateLimit: { calls: 5 } }).exec(() => true),
  soakOnce: builder
    .mutation(Int, { guards })
    .body("n", Int)
    .exec((n) => n),
  soakSlow: builder.query(Boolean, { guards }).exec(async () => {
    await Bun.sleep(30);
    return true;
  }),
  soakLate: builder.query(Boolean, { guards, timeout: 5 }).exec(async () => {
    await Bun.sleep(20);
    return true;
  }),
  soakBroken: builder
    .query(Boolean, { guards })
    .param("n", Int)
    .exec((n) => {
      throw new Error(`soak ${n}`);
    }),
  soakBytes: builder
    .query(ByteStream, { guards })
    .param("chunks", Int)
    .exec((chunks) => {
      let sent = 0;
      return ByteStream.of(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            await Bun.sleep(1);
            if (sent++ < chunks) controller.enqueue(new Uint8Array(20_000));
            else controller.close();
          },
        }),
        { fileName: "soak.bin" },
      );
    }),
  soakLater: builder
    .mutation(Boolean, { guards })
    .body("n", Int)
    .exec(async function (n) {
      await (this as unknown as { soakService: SoakService }).soakService.soakSignal.soakJob(n);
      return true;
    }),
  soakRoom: builder
    .pubsub(Int, { guards })
    .room("roomId", String)
    .exec(() => undefined),
  soakTell: builder
    .message(Int, { guards })
    .msg("n", Int)
    .exec((n) => n),
})) {}
class SoakSignal extends serverSignal(SoakEndpoint, SoakInternal) {}

const soak = new AkanLib("soak", {
  databases: [],
  services: [
    { service: soakSrv, signal: SignalRegistry.registerService("soak", SoakInternal, SoakEndpoint, SoakSignal) },
  ],
  scalars: [],
  option: new AkanOption()
    .applyAdaptor(LlmAdaptorRole as never, SoakLlm as never)
    .setAgentAccess(Public)
    .setClientReport(true),
});

const folder = process.env.AKAN_SOAK_DATA as string;
const env = {
  workspaceRoot: folder,
  port: Number(process.env.PORT),
  database: { sqlite: { filePath: path.join(folder, "app.db"), journalMode: "WAL", busyTimeoutMs: 1000 } },
  solid: { filePath: path.join(folder, "solid.db"), queuePollIntervalMs: 20 },
  security: { jwtSecret: "soak-soak-soak-soak-soak-soak-soak", verifies: [["password"]], sso: {} },
  //? Longer than the clock of a soak runs ahead.
  oauth: { issuer: `http://127.0.0.1:${process.env.PORT}`, accessTokenSeconds: 30 * 24 * 60 * 60 },
  mailer: { address: "smtp.invalid", port: 587, auth: { user: "soak@example.com", pass: "none" } },
} as BackendEnv;

await new AkanServer("soak", env, "all", util, shared, soak).start({ listen: true, web: false });
