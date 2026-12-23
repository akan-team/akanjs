declare module "fontverter" {
  export type FontFormat = "sfnt" | "truetype" | "woff" | "woff2";
  export function convert(font: Buffer, to: FontFormat, from?: FontFormat): Promise<Buffer>;
}
