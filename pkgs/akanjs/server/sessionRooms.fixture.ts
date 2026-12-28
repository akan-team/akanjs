import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { ServiceSignal } from "../signal/signalRegistry";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AppWsData } from "./routing/appWsData";

class SignedIn implements Guard {
  static name = "SignedIn";
  static scope: GuardScope = "account";
  canPass(context: SignalContext) {
    if (context.args[0] === "public") return true;
    if (context.args[0] === "closed") return false;
    return (AppWsData.of(context.getWebSocketContext().ws).credentialExpiresAt() ?? 0) > Date.now();
  }
}

class NewsService extends serve("news" as const, () => ({})) {}
const newsService = ServiceModel.from(NewsService);
class NewsEndpoint extends endpoint(newsService, ({ pubsub }) => ({
  newsOf: pubsub(String, { guards: [SignedIn] }).room("topic", String),
})) {}
class NewsInternal extends internal(newsService, () => ({})) {}
class NewsSignal extends serverSignal(NewsEndpoint, NewsInternal) {}

export const newsSignal = new ServiceSignal(NewsInternal, NewsEndpoint, NewsSignal);

export const createNewsLib = () =>
  new AkanLib("sessionRooms", {
    databases: [],
    services: [{ service: newsService, signal: newsSignal }],
    scalars: [],
    option: new AkanOption(),
  });
