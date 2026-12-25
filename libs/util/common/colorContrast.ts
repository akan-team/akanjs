export const white = "#ffffff";
export const ink = "#111111";

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const rgbOf = (hex: string) => [1, 3, 5].map((idx) => Number.parseInt(hex.slice(idx, idx + 2), 16) / 255);
const hexOf = (rgb: number[]) =>
  `#${rgb
    .map((x) =>
      Math.round(Math.max(0, Math.min(1, x)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

//* Björn Ottosson's OKLab matrices; L, C and h move independently, so a hue survives a lightness change.
export const oklchOf = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map(linear);
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short;
  const a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
  const bb = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  return [lightness, Math.hypot(a, bb), ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360] as const;
};
const linearRgbOf = (lightness: number, chroma: number, hue: number) => {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
};
export const fitGamut = (lightness: number, chroma: number, hue: number) => {
  let c = chroma;
  while (c > 0 && !linearRgbOf(lightness, c, hue).every((x) => x >= -1e-4 && x <= 1 + 1e-4)) c -= 0.002;
  return hexOf(linearRgbOf(lightness, Math.max(c, 0), hue).map((x) => gamma(Math.max(0, Math.min(1, x)))));
};
const luminance = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrastRatio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

export const towardContrast = (hex: string, against: string, target: number, direction: "down" | "up") => {
  const [start, c, h] = oklchOf(hex);
  let lightness = start;
  let out = fitGamut(lightness, c, h);
  while (contrastRatio(out, against) < target && lightness > 0.05 && lightness < 0.98) {
    lightness += direction === "down" ? -0.005 : 0.005;
    out = fitGamut(lightness, c, h);
  }
  return out;
};
export const onColor = (hex: string) => (contrastRatio(white, hex) >= contrastRatio(ink, hex) ? white : ink);
export const worstContrast = (fg: string, ends: string[]) => Math.min(...ends.map((end) => contrastRatio(fg, end)));
