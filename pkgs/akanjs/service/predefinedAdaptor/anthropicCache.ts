export interface AnthropicCacheMarked {
  cache_control?: { type: "ephemeral" };
}

interface AnthropicCacheTurn {
  role: string;
  content: ({ type: string } & AnthropicCacheMarked)[];
}

//? The API keeps a prefix only up to a block that asks for it, for five minutes from its last use, and looks at most 20
//? blocks back from one for what it kept. So the turn that ended the request before is marked too: that is where its
//? copy ends, however many calls the model has made since.
export class AnthropicCache {
  static readonly #kinds = new Set(["text", "image", "document", "tool_use", "tool_result"]);
  static readonly #turnsMarked = 2;

  /** `moving`: this request's context joins its last user turn, and the next request's copy of that turn lacks it. */
  static mark(
    tools: ({ defer_loading?: true } & AnthropicCacheMarked)[],
    turns: AnthropicCacheTurn[],
    { moving }: { moving: boolean },
  ) {
    //? Written at 1.25 times the input price and read at a tenth or less, so a request nobody follows costs more: one
    //? with no tools and no answer before it, as a summary's is, asks for nothing.
    if (!tools.length && !turns.some((turn) => turn.role === "assistant")) return;
    AnthropicCache.#keep(tools.findLast((tool) => !tool.defer_loading));
    const asked = turns.flatMap((turn, at) => (turn.role === "user" ? [at] : []));
    for (const at of asked.slice(-AnthropicCache.#turnsMarked))
      AnthropicCache.#keep(AnthropicCache.#lastKept(turns, at, moving));
  }

  static #lastKept(turns: AnthropicCacheTurn[], at: number, moving: boolean) {
    const blocks = turns[at]?.content ?? [];
    const last = blocks.at(-1);
    const kept = moving && last?.type === "tool_result" ? (blocks.at(-2) ?? turns[at - 1]?.content.at(-1)) : last;
    return kept && AnthropicCache.#kinds.has(kept.type) ? kept : undefined;
  }

  static #keep(marked: AnthropicCacheMarked | undefined) {
    if (marked) marked.cache_control = { type: "ephemeral" };
  }
}
