import path from "node:path";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";

import { type BarcodeFormat, pageDecoderName } from "./barcodeFormats";

const writerFile = Bun.file(
  path.join(path.dirname(Bun.resolveSync("zxing-wasm/writer/zxing_writer.wasm", import.meta.dir)), "zxing_writer.wasm"),
);
await prepareZXingModule({ overrides: { wasmBinary: await writerFile.arrayBuffer() }, fireImmediately: true });

const quiet = 12;

const pictureOf = (width: number, height: number, grayAt: (x: number, y: number) => number): ImageData => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data.fill(grayAt(x, y), at, at + 3);
      data[at + 3] = 255;
    }
  return { width, height, data, colorSpace: "srgb" } as ImageData;
};

const grayOf =
  ({ width, height, data }: ImageData) =>
  (x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? 255 : (data[(y * width + x) * 4] ?? 255);

/** The code with its quiet zone, `scale` pixels to a module; a code of bars alone is drawn 60 modules high. */
export const drawnCode = async (format: BarcodeFormat, value: string, scale = 4) => {
  const { symbol, error } = await writeBarcode(value, { format: pageDecoderName(format) as never });
  if (error) throw new TypeError(`${format}: ${error}`);
  const { data, width } = symbol;
  const height = Math.max(symbol.height, symbol.height === 1 ? 60 : 0);
  return pictureOf((width + 2 * quiet) * scale, (height + 2 * quiet) * scale, (x, y) => {
    const column = Math.floor(x / scale) - quiet;
    const row = Math.floor(y / scale) - quiet;
    if (column < 0 || row < 0 || column >= width || row >= height) return 255;
    return data[(symbol.height === 1 ? 0 : row) * width + column] ?? 255;
  });
};

export const turned = (picture: ImageData) => {
  const gray = grayOf(picture);
  return pictureOf(picture.height, picture.width, (x, y) => gray(y, picture.height - 1 - x));
};

export const flipped = (picture: ImageData) => {
  const gray = grayOf(picture);
  return pictureOf(picture.width, picture.height, (x, y) => gray(picture.width - 1 - x, picture.height - 1 - y));
};

export const blurred = (picture: ImageData, radius = 1) => {
  const gray = grayOf(picture);
  return pictureOf(picture.width, picture.height, (x, y) => {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy += 1)
      for (let dx = -radius; dx <= radius; dx += 1) sum += gray(x + dx, y + dy);
    return sum / (2 * radius + 1) ** 2;
  });
};

export const shrunk = (picture: ImageData) => {
  const gray = grayOf(picture);
  const sumOf = (x: number, y: number) => gray(x, y) + gray(x + 1, y) + gray(x, y + 1) + gray(x + 1, y + 1);
  return pictureOf(picture.width >> 1, picture.height >> 1, (x, y) => sumOf(2 * x, 2 * y) / 4);
};
