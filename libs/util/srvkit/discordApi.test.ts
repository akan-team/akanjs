import { afterEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { DiscordApi } from "./discordApi";
import type { DiscordEmbed } from "./discordApi.helper";

const webhook = "https://discord.com/api/webhooks/1/token";
let fetchSpy: Mock<typeof fetch> | null = null;

const discordStandIn = (answer = () => new Response(null, { status: 204 })) => {
  const sent: { url: string; body: unknown }[] = [];
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return answer();
  }) as typeof fetch);
  return sent;
};

afterEach(() => {
  fetchSpy?.mockRestore();
  fetchSpy = null;
});

describe("DiscordApi", () => {
  test("posts a log line to the webhook without letting it mention anyone", async () => {
    const sent = discordStandIn();
    await Object.assign(new DiscordApi(), { options: { webhook } }).log("@everyone hello");
    expect(sent).toEqual([{ url: webhook, body: { content: "@everyone hello", allowed_mentions: { parse: [] } } }]);
  });

  test("posts an embed next to the message", async () => {
    const sent = discordStandIn();
    const embed = { title: "New signup", color: 0x52c41a, fields: [{ name: "User", value: "u1" }] };
    await Object.assign(new DiscordApi(), { options: { webhook } }).sendWebhookMessageWithEmbed({
      message: "m",
      embed,
    });
    expect(sent[0]?.body).toEqual({ content: "m", embeds: [embed], allowed_mentions: { parse: [] } });
  });

  test("cuts a text and an embed to what Discord takes, so a long report still arrives", async () => {
    const sent = discordStandIn();
    const api = Object.assign(new DiscordApi(), { options: { webhook } });
    const report = `Error: 결제 실패\n${"  at 결제 (pay.ts:1)\n".repeat(500)}`;
    await api.log(report);
    await api.log("🙂".repeat(2_000));
    await api.sendWebhookMessageWithEmbed({
      message: report,
      embed: {
        title: "t".repeat(300),
        description: "d".repeat(5_000),
        fields: Array.from({ length: 30 }, () => ({ name: "n".repeat(300), value: "v".repeat(2_000) })),
        footer: { text: "f".repeat(3_000), icon_url: "https://example.com/i.png" },
        author: { name: "a".repeat(300) },
      },
    });
    const [log, emoji, embedded] = sent.map(({ body }) => body as { content: string; embeds: DiscordEmbed[] });
    expect(log?.content).toHaveLength(2_000);
    expect(log?.content).toStartWith("Error: 결제 실패\n");
    expect(log?.content).toEndWith("…");
    expect(emoji?.content.length).toBeWithin(1_990, 2_001);
    expect(emoji?.content.isWellFormed()).toBe(true);
    expect(embedded?.content).toBe(log?.content);
    const { title = "", description = "", fields = [], footer, author } = embedded?.embeds[0] ?? {};
    expect([title.length, author?.name.length]).toEqual([256, 256]);
    expect(fields.length).toBeLessThanOrEqual(25);
    for (const { name, value } of fields) {
      expect(name.length).toBeWithin(1, 257);
      expect(value.length).toBeWithin(1, 1_025);
    }
    const texts = [
      title,
      description,
      footer?.text ?? "",
      author?.name ?? "",
      ...fields.flatMap((f) => [f.name, f.value]),
    ];
    expect(texts.join("").length).toBeLessThanOrEqual(6_000);
    expect(description).toStartWith("ddd");
  });

  test("waits as long as Discord names and sends then, and gives up on a long wait", async () => {
    const waits = [0.25, 0.01];
    const sent = discordStandIn(() => {
      const retry_after = waits.shift();
      return retry_after === undefined
        ? new Response(null, { status: 204 })
        : Response.json({ message: "You are being rate limited.", retry_after, global: false }, { status: 429 });
    });
    const api = Object.assign(new DiscordApi(), { options: { webhook } });
    const startedAt = performance.now();
    await api.log("x");
    expect(sent).toHaveLength(3);
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(499);

    waits.push(600);
    await expect(api.log("y")).rejects.toThrow("util.error.discordWebhookFailed");
    expect(sent).toHaveLength(4);
  });

  test("reads the wait from the header when a proxy answers without Discord's body", async () => {
    const answers = [new Response("<html>", { status: 429, headers: { "retry-after": "0" } })];
    const sent = discordStandIn(() => answers.shift() ?? new Response(null, { status: 204 }));
    await Object.assign(new DiscordApi(), { options: { webhook } }).log("x");
    expect(sent).toHaveLength(2);
  });

  test("fails when Discord refuses the message or no webhook is configured", async () => {
    discordStandIn(() => new Response(null, { status: 429 }));
    await expect(Object.assign(new DiscordApi(), { options: { webhook } }).log("x")).rejects.toThrow(
      "util.error.discordWebhookFailed",
    );
    await expect(new DiscordApi().log("x")).rejects.toThrow("util.error.adaptorNotConfigured");
  });
});
