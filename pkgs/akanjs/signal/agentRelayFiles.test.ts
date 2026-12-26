import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ENDPOINT_META, getEnv, resetEnvCache } from "akanjs/base";
import { AppHosts } from "akanjs/common";
import {
  AgentMeter,
  AgentRelayFiles,
  AgentRelayPolicy,
  AgentService,
  type AgentWireAttachment,
  type AgentWireMessage,
  AnthropicLlm,
  type LlmOption,
  type LlmTurnRequest,
  OpenaiLlm,
} from "akanjs/service";
import { AgentEndpoint } from "./agent.signal";
import { HttpPeer } from "./httpPeer";

process.env.AKAN_PUBLIC_APP_NAME ??= "relayFiles";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "example.com";
process.env.AKAN_PUBLIC_ENV ??= "local";

interface ModelPart {
  type: string;
  text?: string;
  image_url?: { url: string };
}
interface ModelBody {
  messages: { role: string; content: string | ModelPart[] }[];
}

const asked: string[] = [];
const inside = Bun.serve({
  port: 0,
  fetch: (req) => {
    asked.push(new URL(req.url).pathname);
    return new Response("picture", { headers: { "content-type": "image/png" } });
  },
});
const partsOf = ({ messages }: ModelBody) =>
  messages.flatMap(({ content }) => (typeof content === "string" ? [{ type: "text", text: content }] : content));
let sent: ModelPart[] = [];
//? Reads a turn as a self-hosted chat-completions server does: each picture's address is requested from where it runs.
const model = Bun.serve({
  port: 0,
  fetch: async (req) => {
    sent = partsOf((await req.json()) as ModelBody);
    for (const { image_url } of sent) if (image_url?.url.startsWith("http:")) await fetch(image_url.url);
    return Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] });
  },
});
const insideUrl = `http://127.0.0.1:${inside.port}`;

afterAll(async () => {
  await Promise.all([inside.stop(true), model.stop(true)]);
});
beforeEach(() => {
  asked.length = 0;
  sent = [];
});
afterEach(() => {
  AgentRelayPolicy.use(null);
  AgentMeter.use({ quota: null, usage: null });
});

const picture = (url: unknown, extra: Partial<AgentWireAttachment> = {}) =>
  ({ name: "a.png", mimeType: "image/png", url, ...extra }) as AgentWireAttachment;
const attached = (...attachments: AgentWireAttachment[]): AgentWireMessage[] => [
  { role: "user", text: "look", attachments },
];
const returned = (...attachments: AgentWireAttachment[]): AgentWireMessage[] => [
  { role: "user", text: "look" },
  { role: "assistant", toolCalls: [{ id: "c1", name: "viewImage", args: {} }] },
  { role: "tool", toolResults: [{ id: "c1", name: "viewImage", result: "Attached a.png", attachments }] },
];
const relay = async (
  messages: AgentWireMessage[],
  llmOption: Partial<LlmOption> = {},
  headers: Record<string, string> = {},
) => {
  const agentService = Object.assign(new AgentService(), {
    llm: Object.assign(new OpenaiLlm(), {
      llmOption: {
        apiKey: "k",
        model: "vision",
        host: `http://127.0.0.1:${model.port}/v1`,
        accepts: { image: true },
        ...llmOption,
      },
    }),
  });
  const req = new Request("http://x/api/runAgentTurn", {
    method: "POST",
    headers: { accept: "application/json", ...headers },
  }) as Bun.BunRequest;
  return (await AgentEndpoint[ENDPOINT_META].runAgentTurn?.execFn?.call(
    { agentService },
    messages,
    [],
    [],
    undefined,
    req,
    { id: "u1" },
    null,
  )) as { text: string };
};
const pictures = () => sent.flatMap(({ image_url }) => (image_url ? [image_url.url] : []));
const prompt = () => sent.flatMap(({ text }) => text ?? []).join("\n");

describe("a picture's address in a relayed turn, before a model server on this server's own network", () => {
  test("is not requested for a person, and the turn goes on with a note", async () => {
    expect(await relay(attached(picture(`${insideUrl}/internal.png`)))).toMatchObject({ text: "ok" });
    expect(asked).toEqual([]);
    expect(pictures()).toEqual([]);
    expect(prompt()).toContain("[Attachment not read: a.png (image/png)");
    expect(prompt()).not.toContain("internal.png");
  });

  test("is not requested as a tool result's file either", async () => {
    expect(await relay(returned(picture(`${insideUrl}/internal.png`)))).toMatchObject({ text: "ok" });
    expect(asked).toEqual([]);
    expect(prompt()).toContain("[Attachment not read: a.png (image/png)");
  });

  test("is judged after the app's own request policy, which may put one there itself", async () => {
    AgentRelayPolicy.use((request) => request);
    await relay(attached(picture(`${insideUrl}/internal.png`)));
    expect(asked).toEqual([]);
    AgentRelayPolicy.use((request) => ({ ...request, messages: attached(picture("", { data: "QUJD" })) }));
    await relay(attached(picture("/api/localFile/getBlob/a.png")));
    expect(pictures()).toEqual(["data:image/png;base64,QUJD"]);
  });

  test("is refused on a public host too, which could answer with a redirect into the network", async () => {
    await relay(attached(picture("https://93.184.216.34/a.png")));
    expect(pictures()).toEqual([]);
    expect(prompt()).toContain("[Attachment not read: a.png (image/png)");
  });

  test("goes on under an address `fileOrigins` lists, and `*` lists every public one", async () => {
    await relay(attached(picture(`${insideUrl}/files/a.png`)), { fileOrigins: [`${insideUrl}/files/`] });
    expect(asked).toEqual(["/files/a.png"]);
    await relay(attached(picture(`${insideUrl}/files/../other/a.png`)), { fileOrigins: [`${insideUrl}/files`] });
    await relay(attached(picture(`${insideUrl}/files-of-others/a.png`)), { fileOrigins: [`${insideUrl}/files`] });
    await relay(attached(picture(`${insideUrl}/a.png`)), { fileOrigins: ["*"] });
    expect(asked).toEqual(["/files/a.png"]);
    await relay(attached(picture("https://93.184.216.34/a.png")), { fileOrigins: ["*"] });
    expect(pictures()).toEqual(["https://93.184.216.34/a.png"]);
  });

  test("goes on under the storage's own address", async () => {
    AgentRelayFiles.declareStorage(`${insideUrl}/bucket`);
    await relay(attached(picture(`${insideUrl}/bucket/app/backend/a.png`)));
    await relay(attached(picture(`${insideUrl}/other-bucket/a.png`)));
    expect(asked).toEqual(["/bucket/app/backend/a.png"]);
  });

  describe("on the app's own host", () => {
    const own = "https://app.example.com";
    const stored = `${own}/api/localFile/getBlob/a.png`;
    const sentOf = async (urls: string[], ...rest: [Partial<LlmOption>?, Record<string, string>?]) => {
      await relay(attached(...urls.map((url) => picture(url))), ...rest);
      return pictures();
    };
    const operationMode = process.env.AKAN_PUBLIC_OPERATION_MODE;
    beforeEach(() => AppHosts.declare(["app.example.com", "admin.example.com"]));
    afterEach(() => {
      AppHosts.reset();
      delete process.env.AKAN_API_PREFIX;
      delete process.env.AKAN_PUBLIC_SERVER_PORT;
      if (operationMode === undefined) delete process.env.AKAN_PUBLIC_OPERATION_MODE;
      else process.env.AKAN_PUBLIC_OPERATION_MODE = operationMode;
      resetEnvCache();
      HttpPeer.resolver = null;
    });

    test("goes on where stored files are served, on each of its hosts and on no other port", async () => {
      const files = [stored, "https://admin.example.com/api/localFile/getBlob/b.png?v=2"];
      expect(await sentOf([...files, "https://app.example.com:9000/api/localFile/getBlob/a.png"])).toEqual(files);
      AppHosts.reset();
      expect(await sentOf([stored])).toEqual([]);
    });

    test("is left out for any other route, which may answer with a redirect to an address it was given", async () => {
      const inward = encodeURIComponent(`${insideUrl}/internal.png`);
      const routes = [
        "/",
        `/oauth/authorize?client_id=c&redirect_uri=${inward}`,
        `/en/go?to=${inward}`,
        `/_akan/image?url=${inward}&w=640`,
        "/api/localFile/getBlobs/a.png",
        "/api/localFile/getBlob",
        "/en/api/localFile/getBlob/a.png",
        "/admin/api/localFile/getBlob/a.png",
        `/api/localFile/getBlob/../../../oauth/authorize?redirect_uri=${inward}`,
        `/api/localFile/getBlob/%2e%2e/%2e%2e/%2e%2e/oauth/authorize?redirect_uri=${inward}`,
        `/api/localFile/getBlob/..%2f..%2F..%5coauth/authorize?redirect_uri=${inward}`,
        `/api/localFile/getBlob/a/%2e%2E%2foauth/authorize?redirect_uri=${inward}`,
      ];
      expect(await sentOf(routes.map((route) => `${own}${route}`))).toEqual([]);
      expect(prompt()).toContain("[Attachment not read: a.png (image/png)");
      expect(prompt()).not.toContain("redirect_uri");
    });

    test("is not led inside by a redirect of this server's own in development", async () => {
      const here = Bun.serve({
        port: 0,
        fetch: (req) => {
          const { pathname, searchParams } = new URL(req.url);
          asked.push(pathname);
          return pathname === "/oauth/authorize"
            ? Response.redirect(searchParams.get("redirect_uri") ?? "", 302)
            : new Response("picture", { headers: { "content-type": "image/png" } });
        },
      });
      process.env.AKAN_PUBLIC_SERVER_PORT = String(here.port);
      process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
      resetEnvCache();
      const { origin } = new URL(getEnv().serverHttpUri);
      expect([getEnv().operationMode, origin]).toEqual(["local", `http://localhost:${here.port}`]);
      try {
        const inward = encodeURIComponent(`${insideUrl}/internal.png`);
        await relay(attached(picture(`${origin}/oauth/authorize?redirect_uri=${inward}`)));
        expect(asked).toEqual([]);
        await relay(attached(picture(`${origin}/api/localFile/getBlob/a.png`)));
        expect(asked).toEqual(["/api/localFile/getBlob/a.png"]);
      } finally {
        await here.stop(true);
      }
    });

    test("follows the API prefix and the path a host serves the app under", async () => {
      process.env.AKAN_API_PREFIX = "/backend";
      const moved = `${own}/backend/localFile/getBlob/a.png`;
      expect(await sentOf([stored, moved])).toEqual([moved]);
      delete process.env.AKAN_API_PREFIX;
      const mounted = `${own}/apps/ticket/api/localFile/getBlob/a.png`;
      expect(await sentOf([mounted])).toEqual([]);
      HttpPeer.resolver = () => null;
      const under = { "x-forwarded-prefix": "/apps/ticket" };
      expect(await sentOf([mounted, `${own}/apps/other/api/localFile/getBlob/a.png`], {}, under)).toEqual([mounted]);
    });

    test("goes on under a path its storage or `fileOrigins` names, and neither names the whole host", async () => {
      const files = [`${own}/uploads/a.png`, `${own}/bucket/app/backend/a.png`, `${own}/cdn/a.png`];
      expect(await sentOf(files)).toEqual([]);
      for (const prefix of ["", "/", own, `${own}/`]) AgentRelayFiles.declareStorage(prefix);
      expect(await sentOf([...files, `${own}/oauth/authorize`], { fileOrigins: [own] })).toEqual([]);
      AgentRelayFiles.declareStorage("/uploads");
      AgentRelayFiles.declareStorage(`${own}/bucket/app/backend`);
      expect(await sentOf([...files, `${own}/a.png`], { fileOrigins: [`${own}/cdn`] })).toEqual(files);
    });
  });
});

describe("AgentRelayFiles.checked", () => {
  const records: Record<string, string[]> = {
    "api.provider.example": ["93.184.216.34"],
    "bucket.s3.example": ["93.184.216.35", "2606:4700::1111"],
    "parked.example": ["10.0.0.7"],
    "split.example": ["93.184.216.34", "169.254.169.254"],
  };
  const looked: string[] = [];
  const lookup = async (host: string) => {
    looked.push(host);
    const known = records[host] ?? (/^[\d.]+$|:/.test(host) ? [host] : null);
    if (!known) throw new Error("ENOTFOUND");
    return known.map((address) => ({ address }));
  };
  const hosted = { accepts: { image: true }, fileSource: { host: "https://api.provider.example/v1" } };
  const checked = async (messages: AgentWireMessage[], llm: Parameters<typeof AgentRelayFiles.checked>[1] = hosted) =>
    (await AgentRelayFiles.checked({ messages, tools: [], context: [] }, llm, { lookup, timeoutMs: 50 })).messages;
  beforeEach(() => {
    looked.length = 0;
  });

  test("hands a model outside the network every public address as it was", async () => {
    const messages = attached(
      picture("https://bucket.s3.example/a.png?X-Amz-Signature=ab%2Fc%27d&n=1"),
      picture("data:image/png;base64,QUJD"),
    );
    expect(await checked(messages)).toEqual(messages);
    expect(await checked(returned(...(messages[0]?.attachments ?? [])))).toEqual(
      returned(...(messages[0]?.attachments ?? [])),
    );
  });

  test("notes one that is or resolves to an address inside a network, or is no web address", async () => {
    const refused: unknown[] = [
      "http://10.0.0.7:9000/internal.png",
      "http://0x0a000007/a.png",
      "http://localhost:9000/a.png",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/a.png",
      "http://[::ffff:10.0.0.7]/a.png",
      "https://parked.example/a.png",
      "https://split.example/a.png",
      "https://unknown.example/a.png",
      "file:///srv/a.png",
      "/api/localFile/getBlob/a.png",
      "blob:https://bucket.s3.example/1",
      ["https://bucket.s3.example/a.png"],
      { href: "https://bucket.s3.example/a.png" },
    ];
    for (const url of refused) {
      const [message] = await checked(attached(picture(url)));
      expect([url, message?.attachments]).toEqual([url, undefined]);
      expect(message?.text).toStartWith("look\n\n[Attachment not read: a.png (image/png)");
      const result = (await checked(returned(picture(url))))[2]?.toolResults?.[0];
      expect(result?.attachments).toEqual([
        { name: "a.png", mimeType: "image/png", text: expect.stringContaining("[Attachment not read: a.png") },
      ]);
    }
  });

  test("sends the address it judged, whatever another parser reads in the one it was given", async () => {
    const [message] = await checked(attached(picture("https://bucket.s3.example\\@10.0.0.7/a.png")));
    expect(message?.attachments?.[0]?.url).toBe("https://bucket.s3.example/@10.0.0.7/a.png");
  });

  test("keeps the bytes or text beside an address it takes out", async () => {
    const beside = [picture("http://10.0.0.7/a.png", { data: "QUJD" }), picture("/a.txt", { text: "hi" })];
    const [message] = await checked(attached(...beside));
    expect(message).toEqual({
      role: "user",
      text: "look",
      attachments: [
        { name: "a.png", mimeType: "image/png", data: "QUJD" },
        { name: "a.png", mimeType: "image/png", text: "hi" },
      ],
    });
  });

  test("takes an address out wherever a message holds one", async () => {
    const files = [picture("http://10.0.0.7/a.png")];
    const messages = [
      { role: "assistant", text: "a", attachments: files },
      { role: "tool", attachments: files, toolResults: [] },
      { role: "user", text: "b", toolResults: [{ id: "c1", name: "t", attachments: files }] },
    ] as AgentWireMessage[];
    expect(JSON.stringify(await checked(messages))).not.toContain("10.0.0.7");
  });

  test("looks up a bounded number of hosts, the latest messages' first, and does not wait for a slow one", async () => {
    const many = Array.from({ length: 200 }, (_, at) => picture(`https://h${at}.example/a.png`));
    await checked([...attached(...many), ...attached(picture("https://bucket.s3.example/a.png"))]);
    expect(new Set(looked).size).toBeLessThanOrEqual(AgentRelayFiles.maxLookups + 1);
    expect(looked).toContain("bucket.s3.example");
    const never = { lookup: () => new Promise<never>(() => undefined), timeoutMs: 20 };
    const request = { messages: attached(picture("https://bucket.s3.example/a.png")), tools: [], context: [] };
    const [message] = (await AgentRelayFiles.checked(request, hosted, never)).messages;
    expect(message?.attachments).toBeUndefined();
  });

  test("asks nothing for a turn with no address, or for a model that reads no file", async () => {
    const plain: LlmTurnRequest = { messages: [{ role: "user", text: "hi" }], tools: [], context: [] };
    expect(await AgentRelayFiles.checked(plain, hosted, { lookup })).toBe(plain);
    const withFile: LlmTurnRequest = { ...plain, messages: attached(picture("http://10.0.0.7/a.png")) };
    expect(await AgentRelayFiles.checked(withFile, { fileSource: hosted.fileSource }, { lookup })).toBe(withFile);
    expect(looked).toEqual([]);
  });

  test("a model host that names no server is taken for one inside", async () => {
    for (const host of ["", "localhost:8000/v1", "http://model.internal:8000/v1"]) {
      const llm = { accepts: { image: true }, fileSource: { host } };
      const [message] = await checked(attached(picture("https://bucket.s3.example/a.png")), llm);
      expect([host, message?.attachments]).toEqual([host, undefined]);
    }
  });

  test("an adaptor that does not say where its model runs is taken for one outside", async () => {
    const custom = { accepts: { image: true } };
    const [kept] = await checked(attached(picture("https://bucket.s3.example/a.png")), custom);
    expect(kept?.attachments).toHaveLength(1);
    const [noted] = await checked(attached(picture("https://parked.example/a.png")), custom);
    expect(noted?.attachments).toBeUndefined();
  });

  test("both adaptors name the host their turns go to and the listed origins", () => {
    const llmOption: LlmOption = { host: "http://10.0.0.5:8000/v1", fileOrigins: ["https://cdn.example.com"] };
    for (const llm of [new OpenaiLlm(), new AnthropicLlm()])
      expect(Object.assign(llm, { llmOption }).fileSource).toEqual({
        host: "http://10.0.0.5:8000/v1",
        origins: ["https://cdn.example.com"],
      });
    expect(new URL(Object.assign(new OpenaiLlm(), { llmOption: {} }).fileSource.host).hostname).toBe("api.openai.com");
  });
});
