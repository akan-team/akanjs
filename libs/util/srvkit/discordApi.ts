import { outsideCall } from "akanjs/server";
import { adapt } from "akanjs/service";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";
import type { DiscordEmbed, SendWebhookMessageWithEmbedType } from "./discordApi.helper";
import { PreviewMode } from "./previewMode";
import { SignalTestHarness } from "./signalTestHarness";

export interface DiscordApiOptions {
  tokens?: unknown; //? bot tokens are no longer read; env files outside git still set them
  webhook: string;
}

export class DiscordApi extends adapt("discordApi", ({ env }) => ({
  options: env((options: ModulesOptions) => options.discord),
})) {
  //? What Discord answers 400 past: https://docs.discord.com/developers/resources/message
  static readonly #contentMaxChars = 2_000;
  static readonly #embedMaxChars = 6_000;
  static readonly #waitLimitMs = 10_000;

  get configured() {
    return !!this.options;
  }
  async #post(body: { content: string; embeds?: DiscordEmbed[] }) {
    if (PreviewMode.isOn()) {
      this.logger.info(`webhook post skipped in a preview: ${body.embeds?.length ?? 0} embed(s)`);
      return;
    }
    if (!this.options) throw new Err("util.error.adaptorNotConfigured", { adaptor: "DiscordApi", option: "discord" });
    if (SignalTestHarness.isRunning()) {
      this.logger.debug(`webhook post suppressed in the signal-test harness: ${body.embeds?.length ?? 0} embed(s)`);
      return;
    }
    const text = JSON.stringify({
      content: DiscordApi.#cut(body.content, DiscordApi.#contentMaxChars),
      embeds: body.embeds?.map((embed) => DiscordApi.#fitted(embed)),
      //? No mentions are parsed, so text that reaches a message can never ping @everyone or a role.
      allowed_mentions: { parse: [] },
    });
    const { webhook } = this.options;
    await outsideCall("discord", async () => await DiscordApi.#ask(webhook, text));
  }
  static async #ask(webhook: string, text: string) {
    for (let waitedMs = 0; ;) {
      const response = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return;
      const waitMs = await DiscordApi.#waitMsOf(response);
      if (waitMs === null || waitedMs + waitMs > DiscordApi.#waitLimitMs)
        throw new Err("util.error.discordWebhookFailed", { status: response.status });
      waitedMs += waitMs;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  //? Discord posted nothing it answers 429 to. The body names the seconds as a fraction, the header rounded up.
  static async #waitMsOf(response: Response) {
    if (response.status !== 429) return null;
    const { retry_after: named } = ((await response.json().catch(() => null)) ?? {}) as { retry_after?: number };
    const seconds = Number(named ?? response.headers.get("retry-after") ?? Number.NaN);
    return Number.isFinite(seconds) ? Math.max(250, Math.ceil(seconds * 1000)) : null;
  }
  static #cut(text: string, maxChars: number) {
    if (text.length <= maxChars) return text;
    return `${text.slice(0, maxChars - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
  }
  static #fitted({ title, author, description, fields, footer, ...rest }: DiscordEmbed): DiscordEmbed {
    let left = DiscordApi.#embedMaxChars;
    const take = (text: string, maxChars: number) => {
      const taken = DiscordApi.#cut(text, Math.min(maxChars, left));
      left -= taken.length;
      return taken;
    };
    return {
      ...rest,
      ...(title ? { title: take(title, 256) } : {}),
      ...(author ? { author: { ...author, name: take(author.name, 256) } } : {}),
      ...(description ? { description: take(description, 4_096) } : {}),
      //? A field without a name or a value is refused too, so one that would be left with neither is dropped.
      ...(fields
        ? {
            fields: fields
              .slice(0, 25)
              .flatMap((field) =>
                left > 256 ? [{ ...field, name: take(field.name, 256), value: take(field.value, 1_024) }] : [],
              ),
          }
        : {}),
      ...(footer && left ? { footer: { ...footer, text: take(footer.text, 2_048) } } : {}),
    };
  }
  async log(message: string) {
    await this.#post({ content: message });
  }
  async sendWebhookMessageWithEmbed({ message, embed }: SendWebhookMessageWithEmbedType) {
    await this.#post({ content: message, embeds: [embed] });
  }
}
