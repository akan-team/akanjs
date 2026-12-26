export interface MailBrand {
  name: string;
  siteUrl: string;
  logoUrl?: string;
}

export interface MailAction {
  label: string;
  href: string;
  hint: string;
}

export interface MailTranslation {
  lang: string;
  title: string;
  paragraphs: string[];
}

export interface MailContent {
  brand: MailBrand;
  lang: string;
  preheader: string;
  title: string;
  paragraphs: string[];
  code?: string;
  rows?: (readonly [string, string])[];
  action?: MailAction;
  notes?: string[];
  translation?: MailTranslation;
  footer: string[];
}

export class MailLayout {
  static readonly #font =
    "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  static readonly #mono = "'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

  //? Some mail clients strip <style> but none drop inline styles: inline stays the wide layout, this narrows a phone's.
  static readonly #phoneStyle = [
    "@media only screen and (max-width: 480px) {",
    ".mail-outer { padding: 20px 8px !important; }",
    ".mail-card { padding: 28px 20px !important; border-radius: 14px !important; }",
    ".mail-title { font-size: 20px !important; }",
    ".mail-code { margin-top: 24px !important; padding: 18px 12px !important; font-size: 26px !important; letter-spacing: 5px !important; text-indent: 5px !important; }",
    ".mail-code-long { font-size: 17px !important; letter-spacing: 1px !important; text-indent: 1px !important; }",
    ".mail-row-label, .mail-row-value { display: block !important; width: auto !important; }",
    ".mail-row-label { padding: 12px 14px 2px !important; }",
    ".mail-row-value { padding: 0 14px 12px !important; border-top: 0 !important; }",
    ".mail-button-frame { width: 100% !important; }",
    ".mail-button { display: block !important; padding: 16px 20px !important; text-align: center !important; }",
    "}",
  ].join(" ");

  static escape(value: string) {
    return value.replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
    );
  }
  static hostOf(url: string) {
    return url.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  }
  static #brand({ name, logoUrl }: MailBrand) {
    const logo = logoUrl
      ? `<td style="padding-right: 10px; vertical-align: middle;"><img src="${MailLayout.escape(logoUrl)}" width="36" height="36" alt="" style="display: block; width: 36px; height: 36px; border: 0; border-radius: 9px;" /></td>`
      : "";
    return `<table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>${logo}<td style="vertical-align: middle; font-family: ${MailLayout.#font}; font-size: 19px; font-weight: 700; letter-spacing: -0.2px; color: #18181b;">${MailLayout.escape(name)}</td></tr></table>`;
  }
  static #paragraphs(paragraphs: string[], style: string) {
    return paragraphs.map((text) => `<p style="${style}">${MailLayout.escape(text)}</p>`).join("");
  }
  static #code(code: string) {
    const isShort = code.length <= 8;
    const spacing = isShort ? 8 : 2;
    return `<div class="${isShort ? "mail-code" : "mail-code mail-code-long"}" style="margin: 28px 0 0; padding: 22px 16px; border-radius: 12px; background-color: #f4f4f5; text-align: center; font-family: ${MailLayout.#mono}; font-size: ${isShort ? 32 : 20}px; font-weight: 700; line-height: 1.2; letter-spacing: ${spacing}px; text-indent: ${spacing}px; color: #18181b; word-break: break-all;">${MailLayout.escape(code)}</div>`;
  }
  static #rows(rows: (readonly [string, string])[]) {
    const body = rows
      .map(([label, value], idx) => {
        const line = idx ? "border-top: 1px solid #f0f0f1;" : "";
        return `<tr><td class="mail-row-label" style="${line} width: 96px; padding: 12px 16px; vertical-align: top; font-size: 13px; line-height: 1.5; color: #71717a;">${MailLayout.escape(label)}</td><td class="mail-row-value" style="${line} padding: 12px 16px 12px 0; vertical-align: top; font-size: 14px; line-height: 1.5; font-weight: 600; color: #18181b; word-break: break-all;">${MailLayout.escape(value)}</td></tr>`;
      })
      .join("");
    return `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin: 24px 0 0; border: 1px solid #e4e4e7; border-radius: 12px; border-collapse: separate; font-family: ${MailLayout.#font};">${body}</table>`;
  }
  static #action({ label, href, hint }: MailAction) {
    const url = MailLayout.escape(href);
    return `<table class="mail-button-frame" role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin: 28px 0 0;"><tr><td bgcolor="#18181b" style="border-radius: 10px; background-color: #18181b;"><a class="mail-button" href="${url}" target="_blank" style="display: inline-block; padding: 14px 26px; font-family: ${MailLayout.#font}; font-size: 15px; font-weight: 700; line-height: 1; color: #ffffff; text-decoration: none; border-radius: 10px;">${MailLayout.escape(label)}</a></td></tr></table><p style="margin: 20px 0 0; font-size: 12px; line-height: 1.6; color: #71717a;">${MailLayout.escape(hint)}<br /><a href="${url}" target="_blank" style="color: #52525b; text-decoration: underline; word-break: break-all;">${url}</a></p>`;
  }
  static #translation({ lang, title, paragraphs }: MailTranslation) {
    return `<div lang="${MailLayout.escape(lang)}" style="margin: 28px 0 0; padding: 24px 0 0; border-top: 1px solid #e4e4e7;"><p style="margin: 0 0 8px; font-size: 14px; line-height: 1.5; font-weight: 700; color: #3f3f46;">${MailLayout.escape(title)}</p>${MailLayout.#paragraphs(paragraphs, "margin: 0 0 6px; font-size: 13px; line-height: 1.7; color: #71717a;")}</div>`;
  }
  static #footer({ siteUrl }: MailBrand, lines: string[]) {
    const site = siteUrl
      ? `<p style="margin: 8px 0 0;"><a href="${MailLayout.escape(siteUrl)}" target="_blank" style="color: #71717a; text-decoration: underline;">${MailLayout.escape(MailLayout.hostOf(siteUrl))}</a></p>`
      : "";
    return `${MailLayout.#paragraphs(lines, "margin: 0 0 4px;")}${site}`;
  }
  static html(content: MailContent) {
    const { brand, lang, preheader, title, paragraphs, code, rows, action, notes, translation, footer } = content;
    //? Filler after the preheader keeps inbox previews from running on into the mail's first lines.
    const filler = "&#8203;&nbsp;".repeat(40);
    return `<!DOCTYPE html>
<html lang="${MailLayout.escape(lang)}">
<head>
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light only" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no" />
    <style>${MailLayout.#phoneStyle}</style>
    <title>${MailLayout.escape(title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f4f5; -webkit-text-size-adjust: 100%;">
    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; mso-hide: all;">${MailLayout.escape(preheader)}${filler}</div>
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#f4f4f5" style="background-color: #f4f4f5;">
        <tr>
            <td class="mail-outer" align="center" style="padding: 40px 16px;">
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width: 520px;">
                    <tr>
                        <td style="padding: 0 4px 20px;">${MailLayout.#brand(brand)}</td>
                    </tr>
                    <tr>
                        <td class="mail-card" bgcolor="#ffffff" style="padding: 36px 32px; background-color: #ffffff; border: 1px solid #e4e4e7; border-radius: 16px; font-family: ${MailLayout.#font}; color: #3f3f46; word-break: keep-all; overflow-wrap: anywhere;">
                            <h1 class="mail-title" style="margin: 0 0 16px; font-size: 22px; line-height: 1.4; font-weight: 700; letter-spacing: -0.3px; color: #18181b;">${MailLayout.escape(title)}</h1>
                            ${MailLayout.#paragraphs(paragraphs, "margin: 0 0 12px; font-size: 15px; line-height: 1.7; color: #3f3f46;")}
                            ${code ? MailLayout.#code(code) : ""}
                            ${rows?.length ? MailLayout.#rows(rows) : ""}
                            ${action ? MailLayout.#action(action) : ""}
                            ${notes?.length ? `<div style="margin: 24px 0 0;">${MailLayout.#paragraphs(notes, "margin: 0 0 6px; font-size: 13px; line-height: 1.7; color: #71717a;")}</div>` : ""}
                            ${translation ? MailLayout.#translation(translation) : ""}
                        </td>
                    </tr>
                    <tr>
                        <td style="padding: 24px 4px 0; font-family: ${MailLayout.#font}; font-size: 12px; line-height: 1.7; color: #a1a1aa; word-break: keep-all; overflow-wrap: anywhere;">${MailLayout.#footer(brand, footer)}</td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
  }
  static text(content: MailContent) {
    const { brand, title, paragraphs, code, rows, action, notes, translation, footer } = content;
    return [
      [title, ...paragraphs].join("\n\n"),
      code ?? "",
      (rows ?? []).map(([label, value]) => `${label}: ${value}`).join("\n"),
      action ? `${action.label}\n${action.href}` : "",
      (notes ?? []).join("\n"),
      translation ? [translation.title, ...translation.paragraphs].join("\n") : "",
      ["--", ...footer, brand.siteUrl].filter(Boolean).join("\n"),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
}
