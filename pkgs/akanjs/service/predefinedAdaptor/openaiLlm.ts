import { adapt } from "../adapt";
import {
  type LlmAccepts,
  type LlmAdaptor,
  type LlmLimits,
  type LlmOption,
  llmProviderOf,
  type LlmTurnAnswer,
  type LlmTurnRequest,
} from "./llm.adaptor";
import { LlmCall } from "./llmCall";
import { LlmOverflow } from "./llmOverflow";
import { LlmSpend } from "./llmSpend";
import { type OpenaiAnswer, OpenaiDialect } from "./openaiDialect";

/**
 * The default `LlmAdaptorRole` fill, for every host serving the chat-completions wire. `model` has no default: one
 * would age into a 404 and decide the vision claim on the app's behalf.
 */
export class OpenaiLlm
  extends adapt("akanOpenaiLlm" as const, ({ use }) => ({
    llmOption: use<LlmOption>(),
  }))
  implements LlmAdaptor
{
  static readonly defaultHost = "https://api.openai.com/v1";

  get #host() {
    return this.llmOption.host ?? OpenaiLlm.defaultHost;
  }

  /** No answer ceiling: the dialect sends none, so the provider's own default is the one that applies. */
  get limits(): LlmLimits {
    return this.llmOption.contextWindow ? { window: this.llmOption.contextWindow } : {};
  }

  get accepts(): LlmAccepts | undefined {
    return OpenaiLlm.acceptsOf(this.llmOption);
  }

  /**
   * A named host is text-only until `setLlm({ accepts })` says otherwise: undecodable bytes fail the whole turn.
   * OpenAI's own endpoint named outright is still OpenAI rather than a gateway. Static, so an app's own
   * chat-completions adaptor claims what this one does instead of forking the rule.
   */
  static acceptsOf({ accepts, host }: LlmOption): LlmAccepts | undefined {
    if (accepts) return accepts;
    return !host || llmProviderOf(host) === llmProviderOf(OpenaiLlm.defaultHost) ? { image: true } : undefined;
  }

  async chat(
    request: LlmTurnRequest,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<LlmTurnAnswer | null> {
    const model = request.model || this.llmOption.model;
    if (!this.llmOption.apiKey || !model) {
      this.logger.warn(
        "OpenaiLlm needs both apiKey and model — set them with option.setLlm(). Agent turns are unavailable.",
      );
      return null;
    }
    try {
      const { accepts } = this;
      const { response, call } = await LlmCall.post({
        url: `${this.#host}/chat/completions`,
        headers: { "content-type": "application/json", authorization: `Bearer ${this.llmOption.apiKey}` },
        body: JSON.stringify(OpenaiDialect.requestBody(model, request, { accepts, stream: !!onDelta })),
        streamed: !!onDelta,
        signal,
        until: request.until,
        timeoutMs: this.llmOption.timeoutMs,
        provider: llmProviderOf(this.#host),
        logger: this.logger,
      });
      try {
        if (!response.ok || !response.body) throw await OpenaiLlm.refusal(this.#host, response);
        const answer = onDelta
          ? await OpenaiDialect.consumeStream(call.heard(response.body), onDelta, this.#host, request.tools)
          : OpenaiDialect.turnAnswer((await response.json()) as OpenaiAnswer);
        return { ...answer, model };
      } finally {
        call.end();
      }
    } catch (error) {
      // Rethrown, not `null`: the user needs the provider's refusal, and `null` reads as "no model is configured".
      if (!signal?.aborted) LlmOverflow.failed(this.logger, "LLM", error);
      throw LlmSpend.attach(error, { model });
    }
  }

  static async refusal(host: string, response: Response): Promise<Error> {
    return LlmOverflow.refusal(
      host,
      response.status,
      await OpenaiDialect.reasonOf(response),
      LlmCall.retryAfterOf(response.headers),
    );
  }
}
