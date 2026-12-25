import { lookup } from "node:dns/promises";
import { getEnv } from "akanjs/base";
import { AppHosts, Logger, TrustedProxy } from "akanjs/common";
import type { AgentWireAttachment, LlmAdaptor, LlmTurnRequest } from "./predefinedAdaptor/llm.adaptor";
import { UnreadFiles } from "./unreadFiles";

export interface AgentRelayFilesOptions {
  lookup?: (host: string) => Promise<{ address: string }[]>;
  timeoutMs?: number;
}

type FileJudge = (url: URL) => boolean;

//? Security: a browser writes a relayed turn whole, and the model's server requests each file address in it from where
//? that server runs. One inside this server's network reaches hosts the person cannot, and follows a redirect into them
//? from any public address, so it is handed only addresses the app names. One outside reaches public hosts alone.
export class AgentRelayFiles {
  /** Hosts looked up for one turn; a file on any further one is noted as not read. */
  static readonly maxLookups = 32;
  static readonly lookupMs = 3_000;
  static readonly #warnedLimit = 20;
  static readonly #logger = new Logger("AgentRelayFiles");
  static readonly #storages = new Set<string>();
  static readonly #warned = new Set<string>();

  /** Names the address a storage serves its public files under, so a chat may send them by it. */
  static declareStorage(urlPrefix: string) {
    if (URL.canParse(urlPrefix)) AgentRelayFiles.#storages.add(urlPrefix);
  }

  /** `request` with each file address `llm` may not be handed taken out, a note in the place of a file left empty. */
  static async checked(
    request: LlmTurnRequest,
    llm: Pick<LlmAdaptor, "accepts" | "fileSource">,
    options: AgentRelayFilesOptions = {},
  ): Promise<LlmTurnRequest> {
    if (!llm.accepts?.image && !llm.accepts?.document) return request;
    const files = AgentRelayFiles.#addressed(request);
    if (!files.length) return request;
    const urls = new Map(files.map(({ url }) => [url, AgentRelayFiles.#parse(url)]));
    const mayOpen = await AgentRelayFiles.#judge([...urls.values()], llm, options);
    return UnreadFiles.noted(request, (attachment) => {
      if (!attachment.url) return attachment;
      const url = urls.get(attachment.url);
      //? As parsed here: another parser may read a different host in the text the browser wrote.
      if (url && mayOpen(url)) return url.href === attachment.url ? attachment : { ...attachment, url: url.href };
      if (url && AgentRelayFiles.#isWeb(url)) AgentRelayFiles.#warn(url);
      const { url: _url, ...carried } = attachment;
      return carried.data || carried.text ? carried : "the model may not open the address it was sent by";
    });
  }

  //? The latest message first, so the lookups go to the files just asked about.
  static #addressed({ messages }: LlmTurnRequest): AgentWireAttachment[] {
    return messages.toReversed().flatMap(({ attachments = [], toolResults = [] }) => {
      const returned = toolResults.flatMap((result) => result.attachments ?? []);
      return [...attachments, ...returned].filter(({ url }) => url);
    });
  }

  static #parse(url: unknown): URL | null {
    return typeof url === "string" ? URL.parse(url) : null;
  }

  static async #judge(
    urls: (URL | null)[],
    { fileSource }: Pick<LlmAdaptor, "fileSource">,
    { lookup: resolve = AgentRelayFiles.#lookup, timeoutMs = AgentRelayFiles.lookupMs }: AgentRelayFilesOptions,
  ): Promise<FileJudge> {
    const origins = fileSource?.origins ?? [];
    const named = [...origins, ...AgentRelayFiles.#storages].flatMap((entry) => URL.parse(entry)?.href ?? []);
    const isNamed: FileJudge = (url) =>
      url.protocol === "data:" ||
      AgentRelayFiles.#isOwn(url) ||
      named.some((base) => AgentRelayFiles.#isUnder(base, url));
    const asked = urls.filter((url) => url !== null && AgentRelayFiles.#isWeb(url) && !isNamed(url)) as URL[];
    if (!asked.length) return isNamed;
    const late = new Promise<{ address: string }[]>((settle) => setTimeout(() => settle([]), timeoutMs).unref());
    const isPublic = async (host: string) => {
      const name = host.startsWith("[") ? host.slice(1, -1) : host;
      const addresses = await Promise.race([resolve(name).catch(() => []), late]);
      return addresses.length > 0 && !addresses.some(({ address }) => TrustedProxy.isPrivateAddress(address));
    };
    const isOutside = !fileSource || (await isPublic(URL.parse(fileSource.host)?.hostname ?? ""));
    if (!isOutside && !origins.includes("*")) return isNamed;
    const hosts = [...new Set(asked.map(({ hostname }) => hostname))].slice(0, AgentRelayFiles.maxLookups);
    const answers = await Promise.all(hosts.map(async (host) => ((await isPublic(host)) ? host : null)));
    const publicHosts = new Set(answers);
    return (url) => isNamed(url) || (AgentRelayFiles.#isWeb(url) && publicHosts.has(url.hostname));
  }

  static #isWeb({ protocol }: URL) {
    return protocol === "https:" || protocol === "http:";
  }

  //? The build records an app's hosts without a port, and a name of this app on another port is another program.
  static #isOwn(url: URL) {
    if (!AgentRelayFiles.#isWeb(url)) return false;
    const { operationMode, serverHttpUri, serverPort } = getEnv();
    if (operationMode === "local" && url.origin === new URL(serverHttpUri).origin) return true;
    return AppHosts.allows(url.host) && (!url.port || Number(url.port) === serverPort);
  }

  static #isUnder(base: string, { href }: URL) {
    return href.startsWith(base.endsWith("/") ? base : `${base}/`);
  }

  static readonly #lookup = async (host: string) => await lookup(host, { all: true });

  static #warn({ origin }: URL) {
    if (AgentRelayFiles.#warned.has(origin) || AgentRelayFiles.#warned.size >= AgentRelayFiles.#warnedLimit) return;
    AgentRelayFiles.#warned.add(origin);
    AgentRelayFiles.#logger.warn(
      `A chat's file at ${origin} was not sent to the model by its address. If the app keeps files there, list it: option.setLlm({ fileOrigins: ["${origin}"] }).`,
    );
  }
}
