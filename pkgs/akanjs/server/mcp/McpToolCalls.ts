import type { Logger } from "akanjs/common";
import {
  type McpDocument,
  McpErrorCode,
  type McpExposedEndpoint,
  McpProgress,
  type McpToolResult,
} from "../../signal/mcp";
import type { PagePromptEntry } from "../../signal/mcp/pagePrompt";
import type { McpAuth } from "./McpAuth";
import type { McpDispatcher } from "./McpDispatcher";
import { McpEventStream } from "./McpEventStream";
import type { McpPages } from "./McpPages";
import type { McpCall, McpReply } from "./McpReply";
import { McpSearch } from "./McpSearch";
import type { McpServerOption } from "./mcpServerOption";
import { McpWire } from "./McpWire";

interface McpToolCallsProps {
  auth: McpAuth;
  dispatcher: McpDispatcher;
  pages: McpPages;
  search: McpSearch | null;
  reply: McpReply;
  structuredContent: McpServerOption["structuredContent"];
  logger: Logger;
}

export class McpToolCalls {
  readonly #props: McpToolCallsProps;

  constructor(props: McpToolCallsProps) {
    this.#props = props;
  }

  //? The modern revision has a listing vary with the credential alone, so there a search answers and changes nothing.
  static growsListing(call: McpCall): boolean {
    return call.era !== "modern";
  }

  /** Calls `release` itself: a streamed call keeps its slot until the stream ends. */
  async answer(call: McpCall, document: McpDocument, release: () => void) {
    let streaming = false;
    try {
      const name = call.params.name;
      const page = call.surface.endpoints ? null : await this.#props.pages.toolOf(name);
      if (page) return await this.#pageCall(call, document, page);
      if (typeof name !== "string")
        return McpWire.error(call.id, McpErrorCode.invalidParams, "Missing tool name.", McpWire.invalid);
      const search = call.surface.endpoints ? null : this.#props.search;
      const meta = search && (name === McpSearch.findName || name === McpSearch.readName);
      const named = meta ? McpWire.arguments(call.params) : undefined;
      if (named === null) return McpWire.badArgumentsError(call.id);
      if (search && named && name === McpSearch.findName) return await this.#findTools(call, document, named, search);
      const target = named
        ? McpSearch.readTarget(document, named)
        : { exposed: McpToolCalls.#exposed(call, document, name), args: call.params.arguments };
      if ("refusal" in target)
        return McpWire.error(call.id, McpErrorCode.invalidParams, target.refusal, McpWire.coded(target.code));
      const exposed = target.exposed;
      // Security: not-exposed must read like nonexistent, or the error itself enumerates the private surface.
      if (!exposed)
        return McpWire.error(
          call.id,
          McpErrorCode.invalidParams,
          `Unknown tool: ${name}.`,
          McpWire.coded("unknownTool"),
        );
      const args = McpWire.arguments({ arguments: target.args });
      if (!args) return McpWire.badArgumentsError(call.id);
      const progressToken = McpWire.progressToken(call.req, call.params);
      if (progressToken === undefined) return this.#props.reply.result(call, await this.#dispatch(call, exposed, args));
      streaming = true;
      return await this.#streamed(call, exposed, args, progressToken, release);
    } finally {
      if (!streaming) release();
    }
  }

  // An app-only tool is part of the surface only for a client that renders views; to any other it does not exist.
  static #exposed(call: McpCall, document: McpDocument, name: string) {
    if (document.isAppOnly(name) && !call.ui) return undefined;
    if (call.surface.endpoints && !call.surface.endpoints.has(name)) return undefined;
    return document.findTool(name);
  }

  async #dispatch(call: McpCall, exposed: McpExposedEndpoint, args: Record<string, unknown>) {
    const { dispatcher, pages } = this.#props;
    return await dispatcher.call(exposed, args, call.req, {
      forView: pages.forView(call.ui, McpWire.meta(call.params)),
    });
  }

  async #pageCall(call: McpCall, document: McpDocument, entry: PagePromptEntry) {
    const outcome = await this.#props.pages.toolCall(call, document, entry, McpWire.arguments(call.params));
    if ("badArguments" in outcome) return McpWire.badArgumentsError(call.id);
    return this.#props.reply.result(call, outcome.result);
  }

  //? The new listing is announced on this call's own stream: this server keeps no other to send it on later.
  async #findTools(call: McpCall, document: McpDocument, args: Record<string, unknown>, search: McpSearch) {
    const { auth, dispatcher, reply, structuredContent } = this.#props;
    const visible = await dispatcher.filterForAccount(document.tools, call.req);
    const found = await search.find(visible, args, McpToolCalls.growsListing(call) ? auth.callerKey(call.req) : null);
    if ("error" in found) return McpWire.error(call.id, McpErrorCode.invalidParams, found.error, McpWire.invalid);
    const result = McpSearch.result({ tools: found.tools }, structuredContent !== "declared");
    if (!found.added || !McpWire.acceptsStream(call.req)) return reply.result(call, result);
    const stream = new McpEventStream(() => {});
    stream.write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    stream.write(reply.envelope(call, result));
    stream.close();
    return stream.response();
  }

  // Commits to SSE only once progress is reported: a stream opened up front could no longer answer a 401 challenge.
  // Guards run before a body can report, so authorization is settled by the time it streams.
  async #streamed(
    call: McpCall,
    exposed: McpExposedEndpoint,
    args: Record<string, unknown>,
    progressToken: string | number,
    release: () => void,
  ) {
    const channel = new McpProgress();
    const settled = McpProgress.run(channel, async () => await this.#dispatch(call, exposed, args))
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      )
      .finally(() => {
        channel.end();
        release();
      });
    const reported = await Promise.race([channel.started.then(() => true), settled.then(() => false)]);
    if (!reported) {
      const outcome = await settled;
      if ("error" in outcome) throw outcome.error;
      return this.#props.reply.result(call, outcome.result);
    }
    const stream = new McpEventStream(() => channel.abort());
    void this.#pump(call, channel, settled, stream, progressToken).catch((error: unknown) => {
      this.#props.logger.error(`MCP stream for ${exposed.key} failed: ${error instanceof Error ? error.stack : error}`);
    });
    return stream.response();
  }

  async #pump(
    call: McpCall,
    channel: McpProgress,
    settled: Promise<{ result: McpToolResult } | { error: unknown }>,
    stream: McpEventStream,
    progressToken: string | number,
  ) {
    try {
      for await (const report of channel.reports())
        stream.write({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken, ...report } });
      const outcome = await settled;
      // Should be unreachable (guards throw before any progress); kept so a client is never left hanging.
      stream.write(
        "error" in outcome
          ? McpWire.errorBody(call.id, McpErrorCode.internal, "Internal server error.", { code: "internalError" })
          : this.#props.reply.envelope(call, outcome.result),
      );
    } finally {
      stream.close();
    }
  }
}
