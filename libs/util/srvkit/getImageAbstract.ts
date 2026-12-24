import { ImageDecodes } from "./imageDecodes";
import { UntrustedFetch } from "./untrustedFetch";

const imageMaxBytes = 50 * 1024 * 1024;

const readImageBuffer = async (source: string | Buffer): Promise<Buffer> => {
  if (Buffer.isBuffer(source)) return source;
  if (source.startsWith("file://")) return Buffer.from(await Bun.file(source.replace("file://", "")).arrayBuffer());
  if (source.startsWith("/") && !source.startsWith("/api/") && (await Bun.file(source).exists())) {
    return Buffer.from(await Bun.file(source).arrayBuffer());
  }
  if (!source.includes("://") && !source.startsWith("/") && (await Bun.file(source).exists())) {
    return Buffer.from(await Bun.file(source).arrayBuffer());
  }
  const { body } = await UntrustedFetch.fetch(source, { timeout: 15_000, deadline: 15_000, maxBytes: imageMaxBytes });
  return Buffer.from(await new Response(body).arrayBuffer());
};

//? Best effort: an unreadable or undecodable image yields whatever part could be read instead of an error.
export const getImageAbstract = async (
  source: string | Buffer,
): Promise<{ abstractData?: string; imageSize?: [number, number] }> => {
  const buffer = await readImageBuffer(source).catch(() => null);
  if (!buffer) return {};
  const metadata = await new Bun.Image(buffer).metadata().catch(() => null);
  const abstractData = metadata
    ? await ImageDecodes.run(metadata.width * metadata.height, async () =>
        new Bun.Image(buffer, { maxPixels: ImageDecodes.maxPixels }).placeholder(),
      ).catch(() => undefined)
    : undefined;
  return {
    ...(metadata?.width && metadata.height ? { imageSize: [metadata.width, metadata.height] as [number, number] } : {}),
    ...(abstractData ? { abstractData } : {}),
  };
};
