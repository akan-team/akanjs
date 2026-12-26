import { adapt } from "../adapt";
import {
  type LlmAccepts,
  type LlmAdaptor,
  type LlmFileSource,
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
import { OpenaiKept, type OpenaiMend } from "./openaiKept";
import { OpenaiLessons } from "./openaiLessons";

export type OpenaiRequestBody = ReturnType<typeof OpenaiDialect.requestBody>;

/** A body as `body` hands it on; the host judges it. */
export interface OpenaiSentBody {
  messages: readonly { role: string }[];
  [field: string]: unknown;
}

export interface OpenaiLlmOption extends LlmOption {
  /**
   * Has the last word on each body, after a retry chose its form: a `reasoning_effort`, `thinking: { type:
   * "disabled" }` for DeepSeek, a field one gateway asks for.
   */
  body?: (body: OpenaiRequestBody, request: LlmTurnRequest) => OpenaiSentBody;
}

/**
 * The default `LlmAdaptorRole` fill, for every host serving the chat-completions wire. `model` has no default: one
 * would age into a 404 and decide the vision claim on the app's behalf.
 */
export class OpenaiLlm
  extends adapt("akanOpenaiLlm" as const, ({ use }) => ({
    llmOption: use<OpenaiLlmOption>(),
  }))
  implements LlmAdaptor
{
  static readonly defaultHost = "https://api.openai.com/v1";

  readonly #lessons = new OpenaiLessons();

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

  get fileSource(): LlmFileSource {
    return { host: this.#host, origins: this.llmOption.fileOrigins };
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
      const { response, stream, call } = await this.#send(model, request, !!onDelta, signal);
      try {
        const answer = onDelta
          ? await OpenaiDialect.consumeStream(call.heard(stream), onDelta, this.#host, request.tools)
          : OpenaiDialect.turnAnswer((await response.json()) as OpenaiAnswer, this.#host);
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

  //? A host that asks for reasoning this history does not hold (stored before it was kept, stopped halfway, another
  //? model's), or that refuses the one it holds, as DeepSeek R1 does, would refuse the conversation for good, so it is
  //? asked again in a form its documentation allows, once in each.
  async #send(model: string, request: LlmTurnRequest, streamed: boolean, signal?: AbortSignal) {
    const { accepts } = this;
    const { apiKey, body, timeoutMs, retries } = this.llmOption;
    const learned = this.#lessons.of(model, request.messages);
    const tried = new Set<OpenaiMend>();
    let mend: OpenaiMend | undefined = learned === "bare" ? learned : undefined;
    for (;;) {
      const built = OpenaiDialect.requestBody(model, request, { accepts, stream: streamed, host: this.#host, mend });
      if (!mend && learned === "unthought" && OpenaiKept.lacks(built)) {
        mend = learned;
        continue;
      }
      const { response, call } = await LlmCall.post({
        url: `${this.#host}/chat/completions`,
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body ? body(built, request) : built),
        streamed,
        signal,
        until: request.until,
        timeoutMs,
        retries,
        provider: llmProviderOf(this.#host),
        logger: this.logger,
      });
      if (response.ok && response.body) {
        if (mend && mend !== "signed" && mend !== learned) this.#lessons.learn(model, request.messages, mend);
        return { response, stream: response.body, call };
      }
      const reason = await OpenaiDialect.reasonOf(response);
      call.end();
      if (mend) tried.add(mend);
      const retry: OpenaiMend | null = response.status === 400 ? OpenaiKept.mendOf(reason) : null;
      if (!retry || tried.has(retry))
        throw LlmOverflow.refusal(this.#host, response.status, reason, LlmCall.retryAfterOf(response.headers));
      this.logger.warn(
        `${llmProviderOf(this.#host)} refused this conversation for its reasoning (${reason}); asking once more, ${OpenaiKept.mends[retry]}`,
      );
      mend = retry;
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
