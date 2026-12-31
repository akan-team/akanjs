import type { Logger } from "akanjs/common";
import type { AkanMetricFamily } from "akanjs/service";
import { frameworkLanguageOf, frameworkTextIn } from "../../common/frameworkText";
import { MissingPackage } from "../lifecycle/missingPackage";
import { VisitorLocale } from "../proxy/visitorLocale";
import { ServerLimits } from "../routing/serverLimits";
import type { ChildSupervisor } from "./childSupervisor";
import { GatewayConfig } from "./gatewayConfig";
import { type GatewayPageTexts, gatewayPageTexts } from "./gatewayPage.dictionary";
import { GatewayStatusPage } from "./gatewayStatusPage";

/** Why the gateway answered a request itself, or how it lost the answer a replica had begun. */
export type GatewayAnswerReason =
  | "no_replica"
  | "replica_lost"
  | "answer_cut"
  | "limit"
  | "answer_limit"
  | "address_limit"
  | "too_large"
  | "caller_left"
  | "websocket_limit"
  | "websocket_address_limit"
  | "relay_failed";

//? Counted here, since no replica saw these requests or finished them: the endpoint and page counters are theirs.
export class GatewayAnswers {
  static readonly #refusals: ReadonlySet<GatewayAnswerReason> = new Set([
    "no_replica",
    "limit",
    "answer_limit",
    "address_limit",
    "websocket_limit",
    "websocket_address_limit",
  ]);
  static readonly #retryAfterSeconds = 1;
  static warnEveryMs = 60_000;

  readonly #logger: Logger;
  readonly #counts = new Map<string, { reason: GatewayAnswerReason; statusClass: string; count: number }>();
  readonly #unsaid = new Map<GatewayAnswerReason, number>();
  #quiet: Timer | null = null;
  #failedBuild: string | null = null;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  count(reason: GatewayAnswerReason, status: number) {
    const statusClass = `${Math.floor(status / 100)}xx`;
    const key = `${reason} ${statusClass}`;
    const series = this.#counts.get(key) ?? { reason, statusClass, count: 0 };
    series.count += 1;
    this.#counts.set(key, series);
    if (GatewayAnswers.#refusals.has(reason)) this.#warnOf(reason);
  }

  counted(reason: GatewayAnswerReason, response: Response): Response {
    this.count(reason, response.status);
    return response;
  }

  family(): AkanMetricFamily {
    return {
      name: "akan_gateway_failures_total",
      help: "Requests the gateway refused, or whose answer it lost, by reason and status class; replicas count the rest.",
      type: "counter",
      samples: [...this.#counts.values()].map(({ reason, statusClass, count }) => ({
        labels: { reason, status_class: statusClass },
        value: count,
      })),
    };
  }

  //? The first at once, then one line a minute while callers are still refused: a line each would be a second outage.
  #warnOf(reason: GatewayAnswerReason) {
    this.#unsaid.set(reason, (this.#unsaid.get(reason) ?? 0) + 1);
    if (!this.#quiet) this.#say();
  }

  #say() {
    const parts = [...this.#unsaid].map(([reason, count]) => `${count} ${reason}`);
    this.#unsaid.clear();
    this.#logger.warn(`The gateway refused ${parts.join(", ")} request(s) since the last such line`);
    this.#quiet = setTimeout(() => {
      this.#quiet = null;
      if (this.#unsaid.size) this.#say();
    }, GatewayAnswers.warnEveryMs);
    this.#quiet.unref();
  }

  stop() {
    if (this.#quiet) clearTimeout(this.#quiet);
    this.#quiet = null;
  }

  callerLeft(): Response {
    return this.counted("caller_left", new Response(null, { status: 499, headers: { "cache-control": "no-store" } }));
  }

  noteBuild({ phase, ok, message }: { phase: string; ok: boolean; message?: string }) {
    if (phase === "pages") this.#failedBuild = ok ? null : (message ?? "The build failed");
  }

  //? A replica that booted while the first build failed mounts no page, and its empty 404 leaves a browser blank.
  orFailedBuild(req: Request, response: Response): Response {
    if (this.#failedBuild === null || response.status !== 404) return response;
    if (!req.headers.get("accept")?.includes("text/html")) return response;
    if (response.headers.get("content-type")?.includes("text/html")) return response;
    void response.body?.cancel();
    return GatewayAnswers.#answer(req, 503, {
      heading: ["The app did not build", "앱을 빌드하지 못했습니다"],
      detail: [this.#failedBuild, this.#failedBuild],
      note: GatewayAnswers.#installNote(this.#failedBuild) ?? [
        "Fix the error and save — this page reloads automatically.",
        "오류를 고쳐 저장하면 이 페이지가 저절로 새로고침됩니다.",
      ],
    });
  }

  tooLarge(): Response {
    return this.counted("too_large", ServerLimits.payloadTooLarge());
  }

  replicaLost(req: Request): Response {
    return this.counted("replica_lost", GatewayAnswers.#answer(req, 502, gatewayPageTexts.replicaLost));
  }

  relayFailed(req: Request): Response {
    return this.counted("relay_failed", GatewayAnswers.#answer(req, 502, gatewayPageTexts.relayFailed));
  }

  async busy(req: Request, reason: "limit" | "answer_limit" | "address_limit"): Promise<Response> {
    const response =
      reason === "address_limit"
        ? GatewayAnswers.#answer(req, 429, gatewayPageTexts.addressLimit)
        : GatewayAnswers.#answer(req, 503, gatewayPageTexts[reason === "limit" ? "limit" : "answerLimit"]);
    response.headers.set("retry-after", String(GatewayAnswers.#retryAfterSeconds));
    this.count(reason, response.status);
    if (!req.headers.has("range")) return response;
    //? Safari's player goes by no `Retry-After`: refused in the middle of a video it asks again at once, hundreds of times
    //? a second, and takes the text of the refusal for a part of the video.
    await Bun.sleep(GatewayAnswers.#retryAfterSeconds * 1000);
    response.headers.delete("content-type");
    return new Response(null, response);
  }

  // Stays a 503 for ingress/CDN; the self-reloading HTML is for browser navigations a bare 503 would strand.
  noReplica(req: Request, supervisor: Pick<ChildSupervisor, "crashLoopDetail">): Response {
    const crashDetail = supervisor.crashLoopDetail();
    const attempts = GatewayConfig.devMaxChildBootFailures;
    return this.counted(
      "no_replica",
      crashDetail
        ? GatewayAnswers.#answer(
            req,
            503,
            {
              heading: ["Backend failed to start", "서버를 시작하지 못했습니다"],
              detail: [crashDetail, crashDetail],
              note: GatewayAnswers.#crashNote(crashDetail, attempts),
            },
            `Backend failed to start after ${attempts} boot attempts: ${crashDetail}`,
          )
        : GatewayAnswers.#answer(req, 503, gatewayPageTexts.starting),
    );
  }

  static #installNote(message: string): GatewayPageTexts["note"] | null {
    const [missing] = MissingPackage.in(message, process.cwd());
    return missing
      ? [
          `Run \`bun install\`, or \`bun add ${missing}\` if no package.json lists it. The dev server then restarts and this page reloads on their own.`,
          `\`bun install\`을 실행하세요. package.json에 없는 패키지라면 \`bun add ${missing}\`를 실행하세요. 그러면 개발 서버가 다시 시작하고 이 페이지도 저절로 새로고침됩니다.`,
        ]
      : null;
  }

  static #crashNote(crashDetail: string, attempts: number): GatewayPageTexts["note"] {
    const install = GatewayAnswers.#installNote(crashDetail);
    if (install) return install;
    return [
      `The dev server stopped retrying after ${attempts} failed boots. Fix the error and save — this page reloads automatically.`,
      `개발 서버가 시작에 ${attempts}번 실패해 재시도를 멈췄습니다. 오류를 고쳐 저장하면 이 페이지가 저절로 새로고침됩니다.`,
    ];
  }

  // JSON callers get the payload `HttpClient` restores into an `Err`; bare text would surface as a JSON parse error.
  static #answer(req: Request, status: 429 | 502 | 503, page: GatewayPageTexts, text = page.detail[0]): Response {
    const accept = req.headers.get("accept") ?? "";
    if (accept.includes("text/html"))
      return new Response(GatewayAnswers.#pageOf(req, page), {
        status,
        headers: GatewayStatusPage.headers("text/html; charset=utf-8"),
      });
    if (!accept.includes("application/json"))
      return new Response(text, { status, headers: GatewayStatusPage.headers("text/plain; charset=utf-8") });
    const error = status === 429 ? "base.error.tooManyRequests" : "base.error.serverUnavailable";
    const data = status === 429 ? { status, seconds: GatewayAnswers.#retryAfterSeconds } : { status };
    return Response.json(
      { error, statusCode: status, data, details: text },
      { status, headers: { "cache-control": "no-store" } },
    );
  }

  static #pageOf(req: Request, { heading, detail, note }: GatewayPageTexts): string {
    const lang = frameworkLanguageOf(VisitorLocale.of(req));
    return GatewayStatusPage.html({
      heading: frameworkTextIn(lang, heading),
      detail: frameworkTextIn(lang, detail),
      note: frameworkTextIn(lang, note),
      lang,
    });
  }
}
