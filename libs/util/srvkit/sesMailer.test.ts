import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";

import { EmailApi, type EmailApiOptions } from "./emailApi";
import { SesMailer, type SesMailerOptions } from "./sesMailer";

interface SesRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

const options: SesMailerOptions = {
  region: "us-east-1",
  accessKeyId: "AKIDSTANDIN",
  secretAccessKey: "standin",
  from: "no-reply@verified.test",
};
const encoded = (name: string) => `=?UTF-8?B?${Buffer.from(name, "utf8").toString("base64")}?=`;
const sesOf = (responses: (() => Response)[] = []) => {
  const requests: SesRequest[] = [];
  spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    });
    return (responses.shift() ?? (() => Response.json({ MessageId: "m-1" })))();
  }) as unknown as typeof fetch);
  return requests;
};
const apiWith = (overrides: Partial<EmailApiOptions> = {}) =>
  Object.assign(new EmailApi(), { options: { ...options, ...overrides } as EmailApiOptions });
const mail = { to: "a@client.test", subject: "s", html: "h" };

afterEach(() => mock.restore());

describe("EmailApi over SES", () => {
  it("posts one signed SendEmail request with the mail as Simple content", async () => {
    const requests = sesOf();
    const api = apiWith({ fromName: "Koyo" });
    const quote = { to: "buyer@client.test", cc: ["tax@client.test"], subject: "견적", html: "<p>h</p>" };
    expect(await api.deliverMail(quote)).toEqual({
      isSent: true,
      isUnanswered: false,
      accepted: ["buyer@client.test", "tax@client.test"],
      refused: [],
    });
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.url).toBe("https://email.us-east-1.amazonaws.com/v2/email/outbound-emails");
    expect(request?.headers["content-type"]).toBe("application/json");
    expect(request?.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDSTANDIN\/\d{8}\/us-east-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(request?.body).toEqual({
      FromEmailAddress: `${encoded("Koyo")} <no-reply@verified.test>`,
      Destination: { ToAddresses: ["buyer@client.test"], CcAddresses: ["tax@client.test"] },
      Content: {
        Simple: {
          Subject: { Data: "견적", Charset: "UTF-8" },
          Body: { Html: { Data: "<p>h</p>", Charset: "UTF-8" } },
        },
      },
    });
  });

  it("sends a mail with an attachment as the whole message, its hidden recipients left out of it", async () => {
    const requests = sesOf();
    const attachments = [{ filename: "quote.txt", content: "total 12" }];
    expect(await apiWith().sendMail({ ...mail, bcc: "b@client.test", replyTo: "r@client.test", attachments })).toBe(
      true,
    );
    const [request] = requests;
    const { Raw } = (request?.body.Content ?? {}) as { Raw?: { Data: string } };
    expect(request?.body.Destination).toEqual({ ToAddresses: ["a@client.test"], BccAddresses: ["b@client.test"] });
    expect(request?.body).not.toHaveProperty("ReplyToAddresses");
    const message = Buffer.from(Raw?.Data ?? "", "base64").toString();
    expect(message).toContain("From: no-reply@verified.test");
    expect(message).toContain("Reply-To: r@client.test");
    expect(message).toContain("quote.txt");
    expect(message).toContain(Buffer.from("total 12").toString("base64"));
    expect(message).not.toContain("b@client.test");
  });

  it("sends on behalf of an account from the platform address, answering to the account", async () => {
    const requests = sesOf();
    const sender = { name: '주식회사 "벤더", 영업팀', address: "sales@vendor.test" };
    expect(await apiWith().sendMailOnBehalf(mail, sender)).toBe(true);
    expect(requests[0]?.body).toMatchObject({
      FromEmailAddress: `${encoded(sender.name)} <no-reply@verified.test>`,
      ReplyToAddresses: [`${encoded(sender.name)} <sales@vendor.test>`],
    });
  });

  it("keeps the configured display name on the code and reset mails", async () => {
    const requests = sesOf();
    const api = apiWith({ fromName: "Koyo" });
    expect(await api.sendVerificationCodeMail("someone@client.test", "123456", "koyo.test")).toBe(true);
    expect(await api.sendPasswordResetMail("someone@client.test", "pw", "koyo.test")).toBe(true);
    expect(requests.map(({ body }) => body.FromEmailAddress)).toEqual(
      Array(2).fill(`${encoded("Koyo")} <no-reply@verified.test>`),
    );
  });

  it("takes a sender written with its name, and puts another name before its address alone", async () => {
    const requests = sesOf();
    const from = "코요 <no-reply@verified.test>";
    await apiWith({ from }).sendMail(mail);
    await apiWith({ from, fromName: "Koyo" }).sendMail(mail);
    await apiWith({ from }).sendMailOnBehalf(mail, { name: "Vendor", address: "sales@vendor.test" });
    expect(requests.map(({ body }) => body.FromEmailAddress)).toEqual(
      ["코요", "Koyo", "Vendor"].map((name) => `${encoded(name)} <no-reply@verified.test>`),
    );
  });

  it("reports keys that are not all there as no mailer, and calls nothing", async () => {
    const requests = sesOf();
    const halves = [{ accessKeyId: "" }, { secretAccessKey: "" }, { region: "" }];
    for (const api of [new EmailApi(), ...halves.map((half) => apiWith(half))]) {
      expect(api.configured).toBe(false);
      expect(await api.sendMail(mail)).toBe(false);
    }
    expect(apiWith().configured).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it("answers false on a refusal and logs it without the recipient's local part", async () => {
    sesOf([
      () =>
        Response.json(
          { message: "Email address is not verified: buyer.name@client.test" },
          { status: 400, headers: { "x-amzn-ErrorType": "MessageRejected:http://internal.amazon.com/" } },
        ),
    ]);
    const api = apiWith();
    const error = spyOn(api.logger, "error");
    expect(await api.deliverMail({ ...mail, to: "buyer.name@client.test" })).toMatchObject({
      isSent: false,
      isUnanswered: false,
    });
    const logged = error.mock.calls.map(([line]) => String(line)).join("\n");
    expect(logged).toContain("400 MessageRejected");
    expect(logged).toContain("***@client.test");
    expect(logged).not.toContain("buyer.name");
  });

  it("offers a throttled mail again, then gives up", async () => {
    const delayMs = SesMailer.throttleDelayMs;
    SesMailer.throttleDelayMs = 0;
    try {
      const throttled = () => Response.json({ message: "Maximum sending rate exceeded." }, { status: 429 });
      const once = sesOf([throttled]);
      expect(await apiWith().sendMail(mail)).toBe(true);
      expect(once).toHaveLength(2);
      mock.restore();
      const always = sesOf(Array(4).fill(throttled));
      expect(await apiWith().sendMail(mail)).toBe(false);
      expect(always).toHaveLength(SesMailer.throttleRetryNum + 1);
    } finally {
      SesMailer.throttleDelayMs = delayMs;
    }
  });

  it("says a mail may have gone once SES fell silent or failed over it, and hands it over a single time", async () => {
    const failing = (error: Error) => () => {
      throw error;
    };
    for (const [answer, isUnanswered] of [
      [failing(new DOMException("The operation timed out.", "TimeoutError")), true],
      [failing(Object.assign(new TypeError("closed"), { code: "ECONNRESET" })), true],
      [failing(Object.assign(new TypeError("no route"), { code: "ECONNREFUSED" })), false],
      [() => new Response("", { status: 503 }), true],
    ] as const) {
      const requests = sesOf([answer]);
      expect(await apiWith().deliverMail(mail)).toEqual({ isSent: false, isUnanswered, accepted: [], refused: [] });
      expect(requests).toHaveLength(1);
      mock.restore();
    }
  });

  it("keeps a line break out of the subject", async () => {
    const requests = sesOf();
    await apiWith().sendMail({ ...mail, subject: "Hi\r\nBcc: all@client.test" });
    expect(requests[0]?.body).toMatchObject({ Content: { Simple: { Subject: { Data: "Hi Bcc: all@client.test" } } } });
  });

  it("reads a long refusal in time that grows with its length, and masks every address in it", async () => {
    const refusal = `${"a".repeat(200_000)} kim@client.test, lee@client.test`;
    sesOf([() => Response.json({ message: refusal }, { status: 400 })]);
    const api = apiWith();
    const logged = spyOn(api.logger, "error").mockImplementation(() => undefined);
    const startedAt = performance.now();
    expect(await api.sendMail(mail)).toBe(false);
    expect(performance.now() - startedAt).toBeLessThan(500);
    expect(String(logged.mock.calls[0]?.[0])).toEndWith("a ***@client.test, ***@client.test");
  });

  it("counts a mail as sent once SES took it, whatever its answer reads", async () => {
    sesOf([() => new Response("not json")]);
    expect(await apiWith().sendMail(mail)).toBe(true);
  });

  it("refuses more recipients than one SES message takes", async () => {
    const requests = sesOf();
    const many = Array.from({ length: 50 }, (_, idx) => `c${idx}@client.test`);
    await expect(apiWith().sendMail({ ...mail, bcc: many })).rejects.toThrow("util.error.tooManyRecipients");
    expect(await apiWith().sendMail({ ...mail, to: many })).toBe(true);
    expect(requests).toHaveLength(1);
  });
});
