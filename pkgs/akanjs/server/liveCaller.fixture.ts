import type { SignalContext } from "akanjs/signal";
import { documentQueryHelper } from "../document/documentQuery";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { type InternalArg, Ws } from "../signal/internalArg";
import { middleware } from "../signal/middleware";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { type CrossItemService, crossItemServiceModel } from "./multiInstance.fixture";
import { AppWsData } from "./routing/appWsData";

interface Claims {
  name: string;
  roles?: string[];
}
type Socket = Bun.ServerWebSocket<unknown>;

const claimsOf = (token: string | null) => {
  const claims = token?.split(".")[1];
  return claims ? (JSON.parse(Buffer.from(claims, "base64url").toString()) as Claims) : null;
};

export const answers = {
  gate: null as Promise<void> | null,
  runs: 0,
  left: 0,
  argument: { asked: 0, delayMs: 0, running: 0, most: 0, failures: 0, gate: null as Promise<void> | null },
  teamOf: new Map<string, string>(),
  socket: null as Socket | null,
};

/** The claims of the token a call came with, its own times included, as an app's account argument carries them. */
class Caller implements InternalArg<Claims | null> {
  async getArg(context: SignalContext) {
    const { argument } = answers;
    argument.asked += 1;
    argument.most = Math.max(argument.most, ++argument.running);
    const isFailing = argument.failures > 0;
    if (isFailing) argument.failures -= 1;
    else if (argument.gate) await argument.gate;
    if (argument.delayMs) await Bun.sleep(argument.delayMs);
    argument.running -= 1;
    if (isFailing) throw new Error("the database is away");
    if (context.transport !== "websocket")
      return claimsOf(context.getHttpContext().req.headers.get("authorization")?.replace("Bearer ", "") ?? null);
    answers.socket = context.getWebSocketContext().ws as Socket;
    return claimsOf(AppWsData.of(answers.socket).credentialToken());
  }
}

class Visit implements InternalArg<{ id: string }> {
  getArg() {
    return { id: crypto.randomUUID() };
  }
}

class OfItsCaller extends middleware("ofItsCaller") {
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const answer = await next();
      if (context.transport !== "websocket") return answer;
      const token = AppWsData.of(context.getWebSocketContext().ws as Socket).credentialToken();
      return { ...(answer as object), category: claimsOf(token)?.name ?? "nobody" };
    };
  }
}

class CallerInternal extends internal(crossItemServiceModel, () => ({})) {}
class CallerEndpoint extends endpoint(crossItemServiceModel, () => ({})) {}
const rowsOf = (service: unknown, category: string) =>
  (service as { crossItemService: CrossItemService }).crossItemService.queryInCategory(category);

class CallerSlice extends slice(
  crossItemServiceModel,
  { guards: { root: Public, get: Public, cru: Public } },
  (init) => ({
    ofCaller: init({ guards: [Public] })
      .search("shelf", String)
      .with(Caller, { nullable: true })
      .live()
      .exec(async function (_shelf, caller) {
        answers.runs += 1;
        await answers.gate;
        return rowsOf(this, caller?.name ?? "nobody");
      }),
    ofEverybody: init({ guards: [Public] })
      .live()
      .exec(function () {
        answers.runs += 1;
        return rowsOf(this, "nobody");
      }),
    ofRecent: init({ guards: [Public] })
      .with(Caller, { nullable: true })
      .live()
      .exec(function (caller) {
        answers.runs += 1;
        const since = documentQueryHelper.gte(new Date(Date.now() - 86_400_000));
        return { ...rowsOf(this, caller?.name ?? "nobody"), createdAt: since };
      }),
    ofRole: init({ guards: [Public] })
      .with(Caller, { nullable: true })
      .live()
      .exec(function (caller) {
        return rowsOf(this, caller?.roles?.includes("admin") ? "staff" : "open");
      }),
    ofTeam: init({ guards: [Public] })
      .with(Caller, { nullable: true })
      .live()
      .exec(async function (caller) {
        const team = answers.teamOf.get(caller?.name ?? "") ?? "none";
        answers.runs += 1;
        await answers.gate;
        return rowsOf(this, team);
      }),
    ofVisit: init({ guards: [Public] })
      .search("shelves", [String])
      .with(Visit)
      .live()
      .exec(function (shelves) {
        answers.runs += 1;
        shelves?.push("end");
        return rowsOf(this, shelves?.join("+") ?? "nobody");
      }),
    ofSocket: init({ guards: [Public] })
      .with(Ws)
      .live()
      .exec(function (socket) {
        const { ws, on } = socket as { ws: Socket; on: (event: "unsubscribe", handler: () => void) => void };
        answers.runs += 1;
        on("unsubscribe", () => void (answers.left += 1));
        return rowsOf(this, claimsOf(AppWsData.of(ws).credentialToken())?.name ?? "nobody");
      }),
    ofShelf: init({ guards: [Public], middlewares: [OfItsCaller] })
      .live()
      .exec(function () {
        answers.runs += 1;
        return rowsOf(this, "nobody");
      }),
  }),
) {}
class CallerSignal extends serverSignal(CallerEndpoint, CallerInternal) {}

export const callerSignal = new DatabaseSignal(CallerInternal, CallerEndpoint, CallerSlice, CallerSignal);
