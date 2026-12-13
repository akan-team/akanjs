import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import type { App } from "../commandDecorators";
import { BuildTarget } from "./buildTarget";
import { FontPruner } from "./fontPruner";

const COMPRESSIBLE_EXTS = new Set([".css", ".html", ".js", ".json", ".svg"]);
// Brotli 11 is ~100x slower than gzip: worth it for the one CSS asset per basePath and one dictionary per locale, not
// for hundreds of JS chunks.
const MAX_BROTLI_QUALITY = 11;
const BROTLI_QUALITY_BY_EXT = { ".css": MAX_BROTLI_QUALITY } as const;
const DEFAULT_BROTLI_QUALITY = 9;
const GZIP_LEVEL = 9;
const ROOT_BROTLI_QUALITY: Record<string, number | undefined> = {
  client: undefined,
  styles: undefined,
  dict: MAX_BROTLI_QUALITY,
};
const { formatBytes } = FontPruner;

export interface PrecompressArtifactsResult {
  files: number;
  inputBytes: number;
  outputBytes: number;
  brotliBytes: number;
}

export async function precompressArtifacts(app: App): Promise<PrecompressArtifactsResult> {
  //* WebRouter serves client/, styles/ and dict/ through the same sidecar-aware WebRouteContext.fileResponse.
  const artifactDir = BuildTarget.artifactDirOf(app.dist.cwdPath);
  const roots = Object.entries(ROOT_BROTLI_QUALITY).map(([dir, brotliQuality]) => ({
    root: path.join(artifactDir, dir),
    brotliQuality,
  }));
  const result: PrecompressArtifactsResult = { files: 0, inputBytes: 0, outputBytes: 0, brotliBytes: 0 };

  await Promise.all(roots.map(({ root, brotliQuality }) => precompressRoot(root, result, brotliQuality)));
  if (result.files > 0) {
    app.verbose(
      `[precompress] wrote ${result.files} sidecars (${formatBytes(result.inputBytes)} -> gzip ${formatBytes(
        result.outputBytes,
      )} / br ${formatBytes(result.brotliBytes)})`,
    );
  }
  return result;
}

async function precompressRoot(
  root: string,
  result: PrecompressArtifactsResult,
  brotliQuality?: number,
): Promise<void> {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return;
  const glob = new Bun.Glob("**/*");
  for await (const filePath of glob.scan({ cwd: root, absolute: true })) {
    if (!(await shouldPrecompress(filePath))) continue;
    const bytes = await Bun.file(filePath).bytes();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const gz = Bun.gzipSync(buffer, { level: GZIP_LEVEL });
    const br = brotliCompress(buffer, brotliQuality ?? brotliQualityOf(path.extname(filePath).toLowerCase()));
    //? No 1 KB floor, unlike a response compressed as it is sent: serving a sidecar costs nothing per request.
    const smaller = [
      { ext: ".gz", encoded: gz },
      { ext: ".br", encoded: br },
    ].filter(({ encoded }) => encoded.byteLength < bytes.byteLength);
    if (smaller.length === 0) continue;
    await Promise.all(smaller.map(({ ext, encoded }) => Bun.write(`${filePath}${ext}`, encoded)));
    result.files += 1;
    result.inputBytes += bytes.byteLength;
    result.outputBytes += Math.min(gz.byteLength, bytes.byteLength);
    result.brotliBytes += Math.min(br.byteLength, bytes.byteLength);
  }
}

export async function servedBrotliBytesOf(artifactDir: string, filePath: string): Promise<number> {
  const root = path.relative(artifactDir, filePath).split(path.sep)[0] ?? "";
  if (!Object.hasOwn(ROOT_BROTLI_QUALITY, root) || !(await shouldPrecompress(filePath))) return Bun.file(filePath).size;
  const bytes = await Bun.file(filePath).bytes();
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const quality = ROOT_BROTLI_QUALITY[root] ?? brotliQualityOf(path.extname(filePath).toLowerCase());
  return Math.min(bytes.byteLength, brotliCompress(buffer, quality).byteLength);
}

export function chunkBrotliBytesOf(bytes: Uint8Array): number {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return Math.min(bytes.byteLength, brotliCompress(buffer, brotliQualityOf(".js")).byteLength);
}

function brotliQualityOf(ext: string): number {
  return BROTLI_QUALITY_BY_EXT[ext as keyof typeof BROTLI_QUALITY_BY_EXT] ?? DEFAULT_BROTLI_QUALITY;
}

export function dictionaryBrotliBytesOf(source: string): number {
  const bytes = new TextEncoder().encode(source);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return brotliCompress(buffer, ROOT_BROTLI_QUALITY.dict ?? MAX_BROTLI_QUALITY).byteLength;
}

//? What a browser downloads of a `dict/` file once this phase has run: its `.br`, or the file when that is no smaller.
export async function dictionaryServedBytesOf(source: string): Promise<number> {
  const bytes = new TextEncoder().encode(source);
  const params = {
    [zlib.constants.BROTLI_PARAM_QUALITY]: ROOT_BROTLI_QUALITY.dict ?? MAX_BROTLI_QUALITY,
    [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
  };
  const encoded = await promisify(zlib.brotliCompress)(bytes, { params });
  return Math.min(bytes.byteLength, encoded.byteLength);
}

function brotliCompress(buffer: ArrayBuffer, quality: number): Buffer {
  return zlib.brotliCompressSync(buffer, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buffer.byteLength,
    },
  });
}

async function shouldPrecompress(filePath: string): Promise<boolean> {
  if (filePath.endsWith(".gz") || filePath.endsWith(".br")) return false;
  if (!COMPRESSIBLE_EXTS.has(path.extname(filePath).toLowerCase())) return false;
  return Bun.file(filePath).exists();
}
