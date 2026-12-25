export type DecimalMark = "." | ",";

/** The keypad a phone opens for a number. An iPhone's has no minus, so only a field that takes none asks for it. */
export const keypadOf = (min?: string | number) => (parseFloat(String(min)) >= 0 ? "decimal" : undefined);

export const isNumber = (number: number | null): number is number => number !== null && !Number.isNaN(number);

export const decimalMarkOf = (locale: string): DecimalMark => {
  try {
    return (0.5).toLocaleString([locale, "en"]).includes(",") ? "," : ".";
  } catch {
    //? `Intl` throws at a tag like `en_US`, which an app may name a locale.
    return ".";
  }
};

//? NFKC folds the full-width digits and marks an input method types, but none of these minus signs.
const foldWidth = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212\u30fc]/g, "-")
    .trim();

/** The digits, the sign and the decimal point of a text that a `formatter` drew separators and units into. */
export const stripFormat = (text: string) => {
  const kept = foldWidth(text).replace(/[^\d.-]/g, "");
  const [whole = "", ...fraction] = kept.replace(/-/g, "").split(".");
  return `${kept.startsWith("-") ? "-" : ""}${whole}${fraction.length ? `.${fraction.join("")}` : ""}`;
};

const isGrouped = (digits: string) => /^[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}$/.test(digits.replace(/[.']/g, ","));

/** The number the whole text says: `null` for no text, `NaN` for a text that is no number or could be two. The first of
 *  `marks` is the one the field writes; a lone mark is the decimal one by any of them, unless it groups thousands. */
export const readNumber = (text: string, marks: DecimalMark[]) => {
  const plain = foldWidth(text).replace(/[\s’]/g, "'");
  if (!plain) return null;
  const [, sign, digits = "", exponent = ""] = /^([+-]?)([\d.,']*\d[.,]?)(e[+-]?\d+)?$/i.exec(plain) ?? [];
  if (!digits) return Number.NaN;
  const body = digits.replace(/[.,]$/, "");
  const at = body.search(/[.,](?=\d*$)/);
  const mark = body[at] as DecimalMark | undefined;
  const isDecimal =
    !!mark &&
    body.indexOf(mark) === at &&
    (/[.,']/.test(body.slice(0, at)) || mark === marks[0] || (marks.includes(mark) && !isGrouped(body)));
  const whole = isDecimal ? body.slice(0, at) : body;
  if (/[.,']/.test(whole) && !isGrouped(whole)) return Number.NaN;
  const number = Number(`${sign}${whole.replace(/[.,']/g, "")}.${isDecimal ? body.slice(at + 1) : ""}${exponent}`);
  return Number.isFinite(number) ? number : Number.NaN;
};
