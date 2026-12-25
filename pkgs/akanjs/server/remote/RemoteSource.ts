import { isDeepStrictEqual } from "node:util";
import { ImageResult, type ImageResultValue } from "akanjs/base";
import type { AgentLoopRemote, AgentLoopRemoteResult, AgentTool } from "akanjs/service";
import { imageTypeOf } from "../../common/imageTypeOf";
import { MCP_APP_META, MCP_STATIC_APP_META, MCP_STRUCTURED_NOTE, MCP_UI_MIME_TYPE } from "../../signal/mcp/mcpProtocol";
import { RemoteError } from "./remoteError";
import type { RemoteFetch } from "./RemoteFetch";
import { RemoteMcp, type RemoteMcpCallResult, type RemoteMcpContent, type RemoteMcpTool } from "./RemoteMcp";

export interface RemoteAccess {
  /** The connection's access token, `""` for a remote that asks for none, or `null` with no connection. */
  token(): Promise<string | null>;
  /** Asked after a 401: a renewed token, or `null` once the connection cannot be renewed. */
  renew(): Promise<string | null>;
}

export interface RemoteSourceProps {
  name: string;
  /** The remote's MCP endpoint, as `RemoteSource.endpointOf` normalized it. */
  url: string;
  description: string;
  /** Narrows what the model is listed to these tool names; omitted, every tool the remote lists to the account. */
  allow?: readonly string[];
  access: RemoteAccess;
  fetcher: RemoteFetch;
  clientName?: string;
}

export interface RemoteScreen {
  html: string;
  href?: string;
}

interface RemoteApp {
  resourceUri?: string;
  static: boolean;
  readOnly: boolean;
}

// One remote MCP server as one account sees it: what `agentService.loop({ remotes })` lists and calls.
export class RemoteSource implements AgentLoopRemote {
  static readonly disconnected = "remoteDisconnected";
  //? A view is one file holding its whole client bundle, far past what a tool result may weigh.
  static readonly viewBytes = 8 * 1024 * 1024;
  //? What a run keeps of one result's files; a picture past it stays named in the text as not shown.
  static readonly maxPictures = 4;
  static readonly #fullScreen = /^Open the full screen: (\S+)$/m;

  readonly name: string;
  readonly description: string;
  readonly #props: RemoteSourceProps;
  readonly #apps = new Map<string, RemoteApp>();
  readonly #tools = new Set<string>();
  #client: { token: string; mcp: RemoteMcp } | null = null;

  constructor(props: RemoteSourceProps) {
    this.name = props.name;
    this.description = props.description;
    this.#props = props;
  }

  /** A typed address as an MCP endpoint: a bare origin means the `/mcp` an akan server answers at. */
  static endpointOf(fetcher: RemoteFetch, input: string): string {
    const url = fetcher.parse(input.trim());
    url.hash = "";
    url.search = "";
    if (url.pathname === "/" || url.pathname === "") url.pathname = "/mcp";
    return url.href;
  }

  async list(): Promise<AgentTool[] | null> {
    const listed = await this.#with((mcp) => mcp.listTools());
    if (!listed) return null;
    const allowed = this.#props.allow ? new Set(this.#props.allow) : null;
    const tools = listed.filter((tool) => !allowed || allowed.has(tool.name));
    this.#apps.clear();
    this.#tools.clear();
    for (const tool of tools) {
      this.#tools.add(tool.name);
      const app = RemoteSource.#appOf(tool);
      if (app) this.#apps.set(tool.name, app);
    }
    return tools.map(({ name, description, inputSchema, annotations }) => ({
      name,
      ...(description ? { description } : {}),
      ...(inputSchema ? { parameters: inputSchema } : {}),
      readOnly: annotations?.readOnlyHint === true,
    }));
  }

  async call(tool: string, args: Record<string, unknown>): Promise<AgentLoopRemoteResult> {
    const answer = await this.#with((mcp) => mcp.callTool(tool, args));
    if (!answer)
      return {
        error: `The connection to "${this.name}" is gone. Open its toolkit again to reconnect.`,
        code: RemoteSource.disconnected,
      };
    if (answer.isError)
      return {
        error: RemoteMcp.textOf(answer.content) || "The call failed.",
        ...(answer.code ? { code: answer.code } : {}),
      };
    const { text, attachments } = RemoteSource.#contentOf(tool, answer);
    const files = attachments.length ? { attachments } : {};
    const app = this.#apps.get(tool);
    if (!app) return { result: RemoteSource.#valueOf(text, answer.structuredContent), ...files };
    const href = this.#hrefOf(answer, text);
    //? MCP Apps sends a view's `structuredContent` for its screen and keeps it out of the model's context.
    return {
      result: text,
      ...files,
      view: {
        ...(href ? { href } : {}),
        ...(app.static ? { static: true } : {}),
        ...(app.resourceUri ? { resourceUri: app.resourceUri } : {}),
      },
    };
  }

  /**
   * A static app's screen as the remote rendered it for this account, or `null` when it sent none.
   * Security: reached from a browser with no `approve` in front, so it calls only what the remote lists as a
   * read-only static app.
   */
  async screen(tool: string, args: Record<string, unknown>): Promise<RemoteScreen | null> {
    if (!this.#apps.size && !(await this.list())) return null;
    const app = this.#apps.get(tool);
    if (!app?.static || !app.readOnly) return null;
    const answer = await this.#with((mcp) => mcp.callTool(tool, args, { [MCP_STATIC_APP_META.render]: "html" }));
    if (!answer || answer.isError) return null;
    const html = answer.content.find((part) => part.type === "resource" && part.resource?.mimeType === "text/html")
      ?.resource?.text;
    if (!html) return null;
    const href = this.#hrefOf(answer, RemoteMcp.textOf(answer.content.filter((part) => part.type === "text")));
    return { html, ...(href ? { href } : {}) };
  }

  /**
   * An app's view document, framed for a sandboxed frame on another origin, or `null` when the remote lists no such view.
   * Security: the document is the remote's own script. The policy put ahead of it lets it load only from the remote's
   * origin and connect nowhere, so everything it does goes through the host that frames it.
   */
  async view(uri: string): Promise<string | null> {
    if (!this.#apps.size && !(await this.list())) return null;
    if (![...this.#apps.values()].some((app) => app.resourceUri === uri)) return null;
    const contents = await this.#with((mcp) => mcp.readResource(uri, RemoteSource.viewBytes));
    const html = contents?.find((part) => part.mimeType === MCP_UI_MIME_TYPE)?.text;
    return html ? RemoteSource.framed(html, new URL(this.#props.url).origin) : null;
  }

  /** A call the view itself makes, answered as its server answers a view: raw values, for that frame alone. */
  async viewCall(tool: string, args: Record<string, unknown>): Promise<RemoteMcpCallResult | null> {
    if (!this.#tools.size && !(await this.list())) return null;
    if (!this.#tools.has(tool)) return null;
    return await this.#with((mcp) => mcp.callTool(tool, args, { [MCP_APP_META.view]: true }));
  }

  //? Security: a policy covers only what is parsed after it, so it follows the doctype and nothing else.
  static framed(html: string, origin: string): string {
    const policy = [
      "default-src 'none'",
      "script-src 'unsafe-inline'",
      `style-src 'unsafe-inline' ${origin}`,
      `img-src ${origin} data: blob:`,
      `font-src ${origin} data:`,
      `media-src ${origin} data: blob:`,
      "connect-src 'none'",
      "frame-src 'none'",
      "form-action 'none'",
      `base-uri ${origin}`,
    ].join("; ");
    const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
    const at = /^\s*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
    return `${html.slice(0, at)}${meta}${html.slice(at)}`;
  }

  static #contentOf(tool: string, { content, structuredContent }: RemoteMcpCallResult) {
    const attachments: NonNullable<AgentLoopRemoteResult["attachments"]> = [];
    const parts = content.flatMap((part): RemoteMcpContent[] => {
      if (structuredContent && part.text === MCP_STRUCTURED_NOTE) return [];
      const data = part.type === "image" ? part.data : undefined;
      //? By its bytes, not by the remote's `mimeType`: a provider compares the two and refuses the whole request, and
      //? each later one, over a picture that is not what it is called.
      const mimeType = typeof data === "string" ? imageTypeOf(Buffer.from(data.slice(0, 16), "base64")) : null;
      const isPicture = ImageResult.validate({ data, mimeType } as ImageResultValue);
      if (!isPicture || !data || !mimeType || attachments.length >= RemoteSource.maxPictures) return [part];
      attachments.push({ name: `${tool.slice(0, 64)}-${attachments.length + 1}`, mimeType, data });
      return [{ type: "text", text: "[image attached]" }];
    });
    return { text: RemoteMcp.textOf(parts), attachments };
  }

  /** Text that repeats the structured answer, as MCP asks a server to send it, goes alone; one that says more goes too. */
  static #valueOf(text: string, structuredContent: Record<string, unknown> | undefined): unknown {
    if (!structuredContent || RemoteSource.#repeats(text, structuredContent)) return text;
    return text ? { text, structuredContent } : structuredContent;
  }

  static #repeats(text: string, structuredContent: Record<string, unknown>): boolean {
    try {
      return isDeepStrictEqual(JSON.parse(text), structuredContent);
    } catch {
      return false;
    }
  }

  //? Security: the link is the remote's own text, so it is kept only when it stays on the origin the person connected.
  #hrefOf(answer: RemoteMcpCallResult, text: string): string | undefined {
    const named = answer.structuredContent?.href;
    const candidate = typeof named === "string" && named ? named : RemoteSource.#fullScreen.exec(text)?.[1];
    if (!candidate) return undefined;
    const origin = new URL(this.#props.url).origin;
    const url = URL.parse(candidate, origin);
    return url && url.origin === origin && !url.username && !url.password ? url.href : undefined;
  }

  async #with<T>(run: (mcp: RemoteMcp) => Promise<T>): Promise<T | null> {
    const token = await this.#props.access.token();
    if (token === null) return null;
    try {
      return await run(this.#clientOf(token));
    } catch (error) {
      if (!RemoteSource.#unauthorized(error)) throw error;
    }
    const renewed = await this.#props.access.renew();
    if (renewed === null) return null;
    try {
      return await run(this.#clientOf(renewed));
    } catch (error) {
      if (!RemoteSource.#unauthorized(error)) throw error;
      return null;
    }
  }

  #clientOf(token: string): RemoteMcp {
    if (this.#client?.token === token) return this.#client.mcp;
    const { fetcher, url, clientName } = this.#props;
    const mcp = new RemoteMcp(fetcher, url, token, clientName ? { clientName } : {});
    this.#client = { token, mcp };
    return mcp;
  }

  static #unauthorized(error: unknown): boolean {
    return error instanceof RemoteError && error.code === "remoteUnauthorized";
  }

  static #appOf(tool: RemoteMcpTool): RemoteApp | null {
    const meta = tool._meta;
    const ui = meta?.ui as { resourceUri?: unknown } | undefined;
    const resourceUri = typeof ui?.resourceUri === "string" ? ui.resourceUri : undefined;
    const isStatic = meta?.[MCP_STATIC_APP_META.static] === true;
    if (!resourceUri && !isStatic) return null;
    return {
      ...(resourceUri ? { resourceUri } : {}),
      static: isStatic,
      readOnly: tool.annotations?.readOnlyHint === true,
    };
  }
}
