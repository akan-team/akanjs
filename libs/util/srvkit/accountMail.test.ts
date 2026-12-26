import { afterEach, describe, expect, it } from "bun:test";

import { AccountMail } from "./accountMail";
import { EmailApi, type EmailApiOptions } from "./emailApi";

const localeEnv = ["AKAN_PUBLIC_DEFAULT_LOCALE", "AKAN_PUBLIC_LOCALES"] as const;
const before = localeEnv.map((name) => process.env[name]);
const speak = (defaultLocale: string, locales: string) => {
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = defaultLocale;
  process.env.AKAN_PUBLIC_LOCALES = locales;
};
const linksOf = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
const brandOf = (options: Partial<EmailApiOptions>, host: string) =>
  Object.assign(new EmailApi(), { options: options as EmailApiOptions }).brandOf(host);

describe("AccountMail", () => {
  afterEach(() => {
    for (const [idx, name] of localeEnv.entries()) {
      if (before[idx] === undefined) delete process.env[name];
      else process.env[name] = before[idx];
    }
  });

  it("leads with the app's default language and adds the other one the app speaks", () => {
    const brand = { name: "Koyo", siteUrl: "" };
    speak("en", "en,ko");
    const english = AccountMail.code("135790", { brand });
    expect(english.subject).toBe("[Koyo] Your verification code 135790");
    expect(english.html).toContain('<html lang="en">');
    expect(english.text.indexOf("Your verification code")).toBeLessThan(english.text.indexOf("이메일 인증번호"));
    speak("ko", "en,ko");
    const korean = AccountMail.code("135790", { brand });
    expect(korean.subject).toBe("[Koyo] 인증번호 135790");
    expect(korean.html).toContain('<html lang="ko">');
    expect(korean.text.indexOf("이메일 인증번호")).toBeLessThan(korean.text.indexOf("Your verification code"));
    speak("en", "en");
    expect(AccountMail.code("135790", { brand }).text).not.toMatch(/[가-힣]/);
    expect(AccountMail.code("135790", { brand, lang: "ko" }).subject).toBe("[Koyo] 인증번호 135790");
  });

  it("writes English where neither the app nor the library has the words", () => {
    speak("ja", "ja,ko");
    const { subject, text } = AccountMail.code("135790", { brand: { name: "Koyo", siteUrl: "" } });
    expect(subject).toBe("[Koyo] Your verification code 135790");
    expect(text).toContain("이메일 인증번호");
    expect(text).not.toContain("util.");
  });

  it("links a password reset to the sign-in page it is told, and shows no button when told no page", () => {
    const brand = { name: "svc.test", siteUrl: "" };
    const mailed = AccountMail.passwordReset("a@client.test", "p&<w>", 'https://svc.test/signin?a=1&b="2"', { brand });
    expect(new Set(linksOf(mailed.html))).toEqual(new Set(["https://svc.test/signin?a=1&amp;b=&quot;2&quot;"]));
    expect(mailed.html).toContain("p&amp;&lt;w&gt;");
    expect(mailed.text).toContain('https://svc.test/signin?a=1&b="2"\n');
    expect(mailed.text).toContain("p&<w>");
    const linkless = AccountMail.passwordReset("a@client.test", "pw", "", { brand });
    expect(linksOf(linkless.html)).toEqual([]);
  });

  it("names the site by its host, and an app without one by its name alone", () => {
    expect(brandOf({}, "koyo.test")).toMatchObject({ name: "koyo.test", siteUrl: "https://koyo.test" });
    expect(brandOf({}, "localhost:8282").siteUrl).toBe("http://localhost:8282");
    expect(brandOf({ fromName: "Koyo", logoPath: "/logo.png" }, "koyo.test")).toEqual({
      name: "Koyo",
      siteUrl: "https://koyo.test",
      logoUrl: "https://koyo.test/logo.png",
    });
    expect(brandOf({ logoPath: "/logo.png" }, "Koyo")).toEqual({ name: "Koyo", siteUrl: "", logoUrl: undefined });
  });
});
