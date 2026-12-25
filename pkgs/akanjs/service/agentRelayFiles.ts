import { lookup } from "node:dns/promises";
import { getEnv, normalizeRoutePrefix } from "akanjs/base";
import { AppHosts, Logger, StoredFileUrl, TrustedProxy } from "akanjs/common";
import type { AgentWireAttachment, LlmAdaptor, LlmTurnRequest } from "./predefinedAdaptor/llm.adaptor";
import { UnreadFiles } from "./unreadFiles";

export interface AgentRelayFilesOptions {
  lookup?: (host: string) => Promise<{ address: string }[]>;
  /** The path a host serves this app under, which the addresses of its files then begin with. */
  mount?: string | null;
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

  /**
   * Names the address a storage serves its public files under, or their path on this app's own host, so a chat may
   * send them by it. This app's own host as a whole names nothing.
   */
  static declareStorage(urlPrefix: string) {
    AgentRelayFiles.#storages.add(urlPrefix);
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
      return carried.data || carried.text
        ? carried
        : "the model may not open the address it was sent by, only a copy of the file itself";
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
    { lookup: resolve = AgentRelayFiles.#lookup, timeoutMs = AgentRelayFiles.lookupMs, mount }: AgentRelayFilesOptions,
  ): Promise<FileJudge> {
    const origins = fileSource?.origins ?? [];
    const isNamed = AgentRelayFiles.#namedBy([...origins, ...AgentRelayFiles.#storages], mount ?? "");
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

  //? Security: on this app's own host only the paths files are served under. Any other route may answer with a redirect
  //? to an address it was given, as OAuth sign-in does, and lead a model inside the network wherever that points.
  static #namedBy(entries: string[], mount: string): FileJudge {
    const bases = entries.flatMap((entry) => URL.parse(entry) ?? []);
    const named = bases.filter((base) => base.pathname !== "/" || !AgentRelayFiles.#isOwnHost(base));
    const stored = entries.flatMap((entry) => (entry.startsWith("/") ? (normalizeRoutePrefix(entry) ?? []) : []));
    const paths = [StoredFileUrl.prefix, ...stored].flatMap((path) => [path, `${mount}${path}`]);
    return (url) =>
      url.protocol === "data:" ||
      named.some(({ href }) => AgentRelayFiles.#isUnder(href, url)) ||
      (AgentRelayFiles.#isOwnHost(url) && paths.some((path) => AgentRelayFiles.#isUnder(`${url.origin}${path}`, url)));
  }

  static #isWeb({ protocol }: URL) {
    return protocol === "https:" || protocol === "http:";
  }

  //? The build records an app's hosts without a port, and a name of this app on another port is another program.
  static #isOwnHost(url: URL) {
    if (!AgentRelayFiles.#isWeb(url)) return false;
    const { operationMode, serverHttpUri, serverPort } = getEnv();
    if (operationMode === "local" && url.origin === new URL(serverHttpUri).origin) return true;
    return AppHosts.allows(url.host) && (!url.port || Number(url.port) === serverPort);
  }

  //? A proxy in front may decode an escaped slash before it resolves `..`, and pass on another path than the one here.
  static #isUnder(base: string, { href, pathname }: URL) {
    const decoded = pathname.replace(/%(?:25)*2e/gi, ".").replace(/%(?:25)*(?:2f|5c)/gi, "/");
    return href.startsWith(base.endsWith("/") ? base : `${base}/`) && !decoded.split("/").includes("..");
  }

  static readonly #lookup = async (host: string) => await lookup(host, { all: true });

  static #warn(url: URL) {
    const { origin } = url;
    if (AgentRelayFiles.#warned.has(origin) || AgentRelayFiles.#warned.size >= AgentRelayFiles.#warnedLimit) return;
    AgentRelayFiles.#warned.add(origin);
    const advice = AgentRelayFiles.#isOwnHost(url)
      ? `On the app's own host only files under ${StoredFileUrl.prefix} are. If it serves files under another path, list that path: option.setLlm({ fileOrigins: ["${origin}/<path>"] }).`
      : `If the app keeps files there, list it: option.setLlm({ fileOrigins: ["${origin}"] }).`;
    AgentRelayFiles.#logger.warn(`A chat's file at ${origin} was not sent to the model by its address. ${advice}`);
  }
}
