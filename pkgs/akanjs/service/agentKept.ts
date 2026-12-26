import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AgentSecret } from "./agentSecret";
import type { AgentWireMessage, AgentWireProviderContent } from "./predefinedAdaptor/llm.adaptor";

//? Security: a page holds what the provider wants back and cannot read or write it. Sealed under the servers' own key,
//? a value the page changed, or made up, does not open and is dropped, as if the page had kept none; the provider is
//? then asked in the form for a history whose reasoning is gone. A `providerContent` a page sends is no server's word and
//? is always left out; a transcript the server itself stored goes to `agentService.loop`, which reads it as it is.
/** @internal */
export class AgentKept {
  /** In characters of the sealed value. A longer one is not handed out: the page sends every one back each turn. */
  static readonly limit = 256_000;
  static readonly #ivLength = 12;
  static readonly #tagLength = 16;

  static seal(content: AgentWireProviderContent | undefined): string | undefined {
    if (!content?.unbound) return undefined;
    const iv = randomBytes(AgentKept.#ivLength);
    const cipher = createCipheriv("aes-256-gcm", AgentKept.#key, iv, { authTagLength: AgentKept.#tagLength });
    const body = Buffer.concat([cipher.update(JSON.stringify(content), "utf8"), cipher.final()]);
    const sealed = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    return sealed.length <= AgentKept.limit ? sealed : undefined;
  }

  static opened(messages: AgentWireMessage[]): AgentWireMessage[] {
    if (!Array.isArray(messages)) return messages;
    return messages.map((message) => {
      //? A browser writes the list whole, so an entry may be anything; the request policy refuses what is no message.
      const written = message as AgentWireMessage | null;
      if (written?.kept === undefined && written?.providerContent === undefined) return message;
      const { kept, providerContent: _unsealed, ...said } = message;
      const providerContent = AgentKept.#open(kept);
      return providerContent ? { ...said, providerContent } : said;
    });
  }

  static #open(kept: unknown): AgentWireProviderContent | null {
    if (typeof kept !== "string" || kept.length > AgentKept.limit) return null;
    const bytes = Buffer.from(kept, "base64");
    const body = AgentKept.#ivLength + AgentKept.#tagLength;
    try {
      const iv = bytes.subarray(0, AgentKept.#ivLength);
      const decipher = createDecipheriv("aes-256-gcm", AgentKept.#key, iv, { authTagLength: AgentKept.#tagLength });
      decipher.setAuthTag(bytes.subarray(AgentKept.#ivLength, body));
      const text = Buffer.concat([decipher.update(bytes.subarray(body)), decipher.final()]).toString("utf8");
      return JSON.parse(text) as AgentWireProviderContent;
    } catch {
      return null;
    }
  }

  static get #key(): Buffer {
    return AgentSecret.keyFor("akan.agent.kept.v1");
  }
}
