import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { createServer, type Server, type Socket } from "node:net";

import { EmailApi, type EmailApiOptions } from "./emailApi";

const { createTransport } = await import("nodemailer");
const transported: { from?: unknown }[] = [];
const transportOptions: Record<string, unknown>[] = [];
let transportOf: ((options: Record<string, unknown>) => unknown) | null = null;
mock.module("nodemailer", () => ({
  createTransport: (options: Record<string, unknown>) => {
    transportOptions.push(options);
    if (transportOf) return transportOf(options);
    return {
      sendMail: async (message: { from?: unknown }) => {
        transported.push(message);
        return { accepted: ["standin"] };
      },
    };
  },
}));

describe("EmailApi recipients", () => {
  it("keeps one bare address per entry, trimmed and de-duplicated", () => {
    expect(EmailApi.recipientsOf([" buyer@client.test", "buyer@client.test", "tax@client.co.kr"])).toEqual([
      "buyer@client.test",
      "tax@client.co.kr",
    ]);
  });

  it("accepts an apostrophe in the local part, which nodemailer does not split on", () => {
    expect(EmailApi.recipientsOf(["o'brien@client.test"])).toEqual(["o'brien@client.test"]);
    expect(() => EmailApi.recipientsOf(["o'brien@client.test, b@client.test"])).toThrow("util.error.invalidRecipient");
  });

  it("refuses an entry that nodemailer would expand into several recipients", () => {
    for (const packed of [
      "a@client.test, b@client.test",
      "a@client.test,b@client.test",
      "a@client.test;b@client.test",
      "a@client.test b@client.test",
      "Buyer <a@client.test>",
      "group: a@client.test, b@client.test;",
      '"a@client.test"@client.test',
      "not-an-address",
      "",
    ])
      expect(() => EmailApi.recipientsOf([packed])).toThrow("util.error.invalidRecipient");
  });

  it("refuses more distinct addresses than the cap", () => {
    const addresses = Array.from({ length: 21 }, (_, idx) => `customer${idx}@client.test`);
    expect(() => EmailApi.recipientsOf(addresses)).toThrow("util.error.tooManyRecipients");
    expect(EmailApi.recipientsOf(addresses.slice(0, 20))).toHaveLength(20);
    expect(EmailApi.recipientsOf([...addresses.slice(0, 20), "customer0@client.test"])).toHaveLength(20);
  });

  it("sends nothing on behalf of an account to a recipient that is not one plain address", async () => {
    const sender = { name: "Vendor", address: "sales@vendor.test" };
    const mail = { to: "a@client.test, b@client.test", subject: "Quotation", html: "<p>q</p>" };
    const api = new EmailApi();
    const sent: unknown[] = [];
    api.sendMail = async (outgoing) => {
      sent.push(outgoing);
      return true;
    };
    expect(await api.sendMailOnBehalf(mail, sender)).toBe(false);
    const packedSender = { ...sender, address: "sales@vendor.test, all@vendor.test" };
    expect(await api.sendMailOnBehalf({ ...mail, to: "a@client.test" }, packedSender)).toBe(false);
    expect(await api.sendMailOnBehalf({ ...mail, to: "a@client.test" }, sender)).toBe(true);
    expect(sent).toEqual([
      expect.objectContaining({
        to: "a@client.test",
        replyTo: sender,
        from: expect.objectContaining({ name: "Vendor" }),
      }),
    ]);
  });
});

describe("EmailApi recipient validation before a send", () => {
  const localPart = (length: number) => "a".repeat(length);
  const longDomain = `${Array.from({ length: 4 }, () => "d".repeat(60)).join(".")}.test`;
  const api = Object.assign(new EmailApi(), {
    options: { address: "smtp.invalid", auth: { user: "smtp-login@relay.test", pass: "standin" } },
  });
  const send = (mail: Parameters<EmailApi["sendMail"]>[0]) => api.sendMail({ subject: "s", html: "h", ...mail });

  it("sends to one plain address at the length limits", async () => {
    transported.length = 0;
    const atLimit = `${localPart(64)}@${"d".repeat(184)}.test`;
    expect(atLimit).toHaveLength(254);
    expect(EmailApi.recipientOf(atLimit)).toBe(atLimit);
    expect(await send({ to: "buyer@client.test", cc: [{ name: "Tax", address: atLimit }] })).toBe(true);
    expect(transported).toHaveLength(1);
  });

  it("refuses a list, a line break, a display name or a group in any recipient field", async () => {
    transported.length = 0;
    for (const mail of [
      { to: "a@client.test, b@client.test" },
      { to: ["a@client.test", "b@client.test;c@client.test"] },
      { cc: "a@client.test\r\nBcc: b@client.test" },
      { bcc: "a@client.test\n" },
      { to: "Buyer <a@client.test>" },
      { to: { name: "Buyer", address: "a@client.test, b@client.test" } },
      { to: { name: "Buyer\r\nBcc: b@client.test", address: "a@client.test" } },
      { to: { name: "Team", group: [{ address: "a@client.test" }, { address: "b@client.test" }] } },
      { envelope: { to: "a@client.test, b@client.test" } },
    ])
      await expect(send(mail)).rejects.toThrow("util.error.invalidRecipient");
    expect(transported).toHaveLength(0);
  });

  it("refuses a local part past 64 characters and an address past 254", async () => {
    transported.length = 0;
    const longLocal = `${localPart(65)}@client.test`;
    const longAddress = `${localPart(10)}@${longDomain}`;
    expect(longAddress.length).toBeGreaterThan(254);
    for (const address of [longLocal, longAddress]) {
      expect(EmailApi.isPlainAddress(address)).toBe(false);
      expect(() => EmailApi.recipientOf(address)).toThrow("util.error.recipientTooLong");
      await expect(send({ to: address })).rejects.toThrow("util.error.recipientTooLong");
      await expect(send({ to: "a@client.test", bcc: [{ name: "B", address }] })).rejects.toThrow(
        "util.error.recipientTooLong",
      );
    }
    expect(transported).toHaveLength(0);
  });

  it("finishes on an address that never ends, in a process that can be stopped", () => {
    const script = `const { EmailApi } = await import(${JSON.stringify(`${import.meta.dir}/emailApi.ts`)}); for (const shape of ["a", "a.", "a@", "."]) EmailApi.isPlainAddress("a@" + shape.repeat(300_000) + ",");`;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      timeout: 5_000,
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(child.exitCode).toBe(0);
  }, 20_000);
});

describe("EmailApi sender", () => {
  const auth = { user: "smtp-login@relay.test", pass: "standin" };
  const sendWith = async (options: EmailApiOptions) => {
    transported.length = 0;
    const api = Object.assign(new EmailApi(), { options });
    expect(await api.sendVerificationCodeMail("someone@client.test", "123456", "svc")).toBe(true);
    expect(await api.sendMail({ to: "someone@client.test", subject: "s", html: "<p>h</p>" })).toBe(true);
    expect(
      await api.sendMailOnBehalf(
        { to: "someone@client.test", subject: "s", html: "h" },
        { name: "Org", address: "org@client.test" },
      ),
    ).toBe(true);
    return transported.map(({ from }) => from);
  };

  it("sends from the verified sender when one is set", async () => {
    expect(await sendWith({ address: "smtp.invalid", auth, from: "no-reply@verified.test" })).toEqual([
      "no-reply@verified.test",
      "no-reply@verified.test",
      { name: "Org", address: "no-reply@verified.test" },
    ]);
  });

  it("falls back to the SMTP login when no sender is set", async () => {
    expect(await sendWith({ address: "smtp.invalid", auth })).toEqual([
      "smtp-login@relay.test",
      "smtp-login@relay.test",
      { name: "Org", address: "smtp-login@relay.test" },
    ]);
  });

  it("puts the platform's name before the sender, but not over one a mail brings itself", async () => {
    const [code, own, onBehalf] = await sendWith({ address: "smtp.invalid", auth, fromName: "Koyo" });
    expect(code).toEqual({ name: "Koyo", address: "smtp-login@relay.test" });
    expect(own).toEqual({ name: "Koyo", address: "smtp-login@relay.test" });
    expect(onBehalf).toEqual({ name: "Org", address: "smtp-login@relay.test" });
  });

  it("puts another name before the address alone of a sender written with its own", async () => {
    const from = '"Koyo, Inc." <no-reply@verified.test>';
    expect(await sendWith({ address: "smtp.invalid", auth, from })).toEqual([
      from,
      from,
      { name: "Org", address: "no-reply@verified.test" },
    ]);
    const [code] = await sendWith({ address: "smtp.invalid", auth, from, fromName: "Koyo" });
    expect(code).toEqual({ name: "Koyo", address: "no-reply@verified.test" });
  });
});

describe("EmailApi on the wire", () => {
  const servers: Server[] = [];
  const sockets: Socket[] = [];
  const html = "<p>본문</p>";

  afterEach(() => {
    transportOf = null;
    transportOptions.length = 0;
    for (const socket of sockets.splice(0)) socket.destroy();
    for (const server of servers.splice(0)) server.close();
  });

  //? A mail server that answers each command as `replyTo` says, `null` for not at all; `mails` are the bodies it was handed.
  const smtpStandIn = async (replyTo: (line: string) => string | null | undefined = () => undefined) => {
    const mails: string[] = [];
    let connectionNum = 0;
    const server = createServer((socket) => {
      connectionNum += 1;
      sockets.push(socket);
      let isInData = false;
      let text = "";
      const reply = (line: string, usual: string) => {
        const answer = replyTo(line);
        if (answer !== null) socket.write(`${answer ?? usual}\r\n`);
      };
      socket.on("error", () => undefined);
      reply("GREETING", "220 standin");
      socket.on("data", (chunk) => {
        text += chunk.toString();
        for (let end = text.indexOf("\r\n"); end >= 0; end = text.indexOf("\r\n")) {
          const line = text.slice(0, end);
          text = text.slice(end + 2);
          if (isInData && line !== ".") mails.push(`${mails.pop() ?? ""}${line}\n`);
          else if (isInData) {
            isInData = false;
            reply("BODY", "250 queued");
          } else if (line.startsWith("DATA")) {
            isInData = true;
            mails.push("");
            reply(line, "354 go on");
          } else reply(line, "250 ok");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    const { port } = server.address() as { port: number };
    return { port, mails, connectionNumOf: () => connectionNum };
  };
  const apiOn = (port: number, limitMs = 200) => {
    transportOf = (options) =>
      createTransport({
        ...options,
        ...Object.fromEntries(["connectionTimeout", "greetingTimeout", "socketTimeout"].map((key) => [key, limitMs])),
      });
    const options: EmailApiOptions = {
      address: "127.0.0.1",
      port,
      requireTLS: false,
      auth: { user: "login@relay.test", pass: "standin" },
    };
    const api = Object.assign(new EmailApi(), { options });
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const)
      spyOn(api.logger, level).mockImplementation((line) => void lines.push(`${level} ${String(line)}`));
    return { api, lines };
  };

  it("gives a silent mail server 20 seconds, and speaks TLS from the start on port 465 alone", async () => {
    transportOptions.length = 0;
    const auth = { user: "login@relay.test", pass: "standin" };
    for (const options of [
      { address: "smtp.invalid", auth },
      { address: "smtp.invalid", port: 465, auth },
      { address: "smtp.invalid", port: 2465, secure: true, auth },
      { address: "127.0.0.1", port: 1025, requireTLS: false, auth },
    ])
      await Object.assign(new EmailApi(), { options }).sendMail({ to: "a@client.test", subject: "s", html });
    expect(transportOptions.map(({ host, port, secure, requireTLS }) => ({ host, port, secure, requireTLS }))).toEqual([
      { host: "smtp.invalid", port: 587, secure: false, requireTLS: true },
      { host: "smtp.invalid", port: 465, secure: true, requireTLS: true },
      { host: "smtp.invalid", port: 2465, secure: true, requireTLS: true },
      { host: "127.0.0.1", port: 1025, secure: false, requireTLS: false },
    ]);
    for (const { connectionTimeout, greetingTimeout, socketTimeout, dnsTimeout } of transportOptions)
      expect([connectionTimeout, greetingTimeout, socketTimeout, dnsTimeout]).toEqual(Array(4).fill(20_000));
  });

  it("says a mail may have gone once its server fell silent with it, and hands it over a single time", async () => {
    for (const [silentAt, isUnanswered] of [
      ["GREETING", false],
      ["BODY", true],
    ] as const) {
      const { port, mails, connectionNumOf } = await smtpStandIn((line) => (line === silentAt ? null : undefined));
      const { api, lines } = apiOn(port);
      const mail = { to: "ann@client.test", subject: "s", html };
      expect(await api.deliverMail(mail)).toEqual({ isSent: false, isUnanswered, accepted: [], refused: [] });
      expect(await api.sendMail(mail)).toBe(false);
      expect([mails.length, connectionNumOf()]).toEqual([isUnanswered ? 2 : 0, 2]);
      expect(lines).toHaveLength(2);
      expect(lines[0]?.includes("may or may not have gone")).toBe(isUnanswered);
      expect(lines.join("\n")).not.toContain("ann@");
    }
  });

  it("tells a server that hangs up over the mail from one that cannot be reached", async () => {
    const { port } = await smtpStandIn((line) => {
      if (line === "BODY") for (const socket of sockets) socket.destroy();
      return undefined;
    });
    const mail = { to: "ann@client.test", subject: "s", html };
    expect(await apiOn(port).api.deliverMail(mail)).toMatchObject({ isSent: false, isUnanswered: true });
    expect(await apiOn(1).api.deliverMail(mail)).toMatchObject({ isSent: false, isUnanswered: false });
  });

  it("counts in the metrics how the mail server answered", async () => {
    const { __akanMetricRegistry: registry } = process as unknown as {
      __akanMetricRegistry: {
        snapshot: () => { name: string; samples: { labels: Record<string, string>; value: number }[] }[];
      };
    };
    const countsOf = () => {
      const samples = registry.snapshot().find(({ name }) => name === "akan_outside_calls_total")?.samples ?? [];
      const mails = samples.filter(({ labels }) => labels.service === "mail");
      return ["ok", "failed", "timeout"].map(
        (outcome) => mails.find(({ labels }) => labels.outcome === outcome)?.value ?? 0,
      );
    };
    const mail = { to: "ann@client.test", subject: "s", html };
    for (const [replyTo, added] of [
      [() => undefined, [1, 0, 0]],
      [(line: string) => (line === "BODY" ? "554 refused" : undefined), [0, 1, 0]],
      [() => null, [0, 0, 1]],
    ] as const) {
      const { port } = await smtpStandIn(replyTo);
      const before = countsOf();
      await apiOn(port).api.sendMail(mail);
      expect(countsOf().map((count, idx) => count - (before[idx] ?? 0))).toEqual([...added]);
    }
  });

  it("names the recipients the server refused, and writes no address of theirs in the log", async () => {
    const refuseNo = (line: string) =>
      /^RCPT TO:<(no|gone)/.test(line) ? `550 no such user ${line.slice(9, -1)}` : undefined;
    const { port } = await smtpStandIn(refuseNo);
    const some = apiOn(port);
    const mail = { to: ["ann@client.test", "no@client.test"], cc: "gone@other.test", subject: "s", html };
    expect(await some.api.deliverMail(mail)).toEqual({
      isSent: true,
      isUnanswered: false,
      accepted: ["ann@client.test"],
      refused: ["no@client.test", "gone@other.test"],
    });
    expect(await some.api.sendMail(mail)).toBe(true);
    expect(some.lines).toEqual(
      Array(2).fill("warn sendMail: 2 of 3 recipients refused: ***@client.test,***@other.test (550,550)"),
    );

    const none = apiOn(port);
    const refusedMail = { ...mail, to: "no@client.test", cc: undefined };
    expect(await none.api.deliverMail(refusedMail)).toEqual({
      isSent: false,
      isUnanswered: false,
      accepted: [],
      refused: ["no@client.test"],
    });
    expect(none.lines).toHaveLength(1);
    expect(none.lines[0]).toStartWith("error ");
    expect(none.lines[0]).toContain("550 no such user ***@client.test");
  });

  it("sends the two built-in mails with a text part that says what the page says", async () => {
    const { port, mails } = await smtpStandIn();
    const { api } = apiOn(port);
    expect(await api.sendVerificationCodeMail("ann@client.test", "929292", "svc.test")).toBe(true);
    expect(await api.sendPasswordResetMail("ann@client.test", "p&<w>", "svc.test")).toBe(true);
    const textOf = (mail = "") => {
      const [, head = "", body = ""] = /Content-Type: text\/plain([\s\S]*?)\n\n([\s\S]*?)\n--/.exec(mail) ?? [];
      if (/base64/.test(head)) return Buffer.from(body, "base64").toString();
      return Buffer.from(
        body.replace(/=\n/g, "").replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
        "latin1",
      ).toString();
    };
    const [code = "", reset = ""] = mails.map((mail) => textOf(mail));
    expect(code).toContain("929292");
    expect(code).toContain("인증번호");
    expect(reset).toContain("ann@client.test");
    expect(reset).toContain("p&<w>");
    expect(reset).toContain("https://svc.test");
    for (const mail of mails) expect(mail).toContain("Content-Type: text/html");
  });
});
