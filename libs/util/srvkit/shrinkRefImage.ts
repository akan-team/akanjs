import { ImageDecodes } from "./imageDecodes";

/**
 * 레퍼런스로 보낼 그림 한 장이 넘지 말아야 할 크기. 바이트댄스 Ark 는 data URL 한 장이 256KB 를
 * 넘으면 요청을 거절한다 — 이 프로젝트에서 seedream·gpt-image 로 보낸 레퍼런스가 전부(0.46~1.15MB)
 * 그 선을 넘어 5건 중 5건이 실패했다. 같은 그림으로 gemini 는 112건 성공했으므로 그림이 아니라
 * 크기가 문제였다. 한도는 base64 로 4/3 배 불어난 data URL 기준이므로, 여유를 두어 240KB 로 잡고 그 크기로 잰다.
 */
const REF_MAX_DATA_URL_BYTES = 240 * 1024;
//? "data:image/jpeg;base64," and the JSON quoting around it.
const DATA_URL_OVERHEAD_BYTES = 64;
/** 레퍼런스는 "무엇을 닮게 할지" 를 알려주는 용도라 원본 해상도가 필요 없다. */
const REF_MAX_EDGE = 1024;
const REF_MIN_QUALITY = 50;

const dataUrlBytesOf = (byteLength: number) => Math.ceil(byteLength / 3) * 4 + DATA_URL_OVERHEAD_BYTES;

interface ShrunkImage {
  base64: string;
  mimetype: string;
}
interface RefImageBudget {
  maxDataUrlBytes?: number;
  maxEdge?: number;
}
/**
 * 레퍼런스 그림을 보내기 좋은 크기로 줄인다. 이미 작으면 그대로 둔다.
 *
 * 긴 변을 먼저 줄이고, 그래도 크면 jpeg 품질을 낮춰 가며 한계 안으로 넣는다. 줄이다 실패하면
 * (형식을 못 읽는 등) 원본을 그대로 돌려준다 — 레퍼런스가 없는 것보다는 큰 채로라도 보내는 편이 낫다.
 */
export const shrinkRefImage = async (
  buffer: Buffer,
  mimetype: string,
  { maxDataUrlBytes = REF_MAX_DATA_URL_BYTES, maxEdge = REF_MAX_EDGE }: RefImageBudget = {},
): Promise<ShrunkImage> => {
  const original = { base64: buffer.toString("base64"), mimetype };
  const fitsDataUrl = (byteLength: number) => dataUrlBytesOf(byteLength) <= maxDataUrlBytes;
  if (fitsDataUrl(buffer.byteLength)) return original;
  try {
    const { width, height } = await new Bun.Image(buffer).metadata();
    return await ImageDecodes.run(width * height, async () => {
      const image = new Bun.Image(buffer, { autoOrient: true, maxPixels: ImageDecodes.maxPixels });
      const resized = image.resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true });
      for (const quality of [82, 70, 60, REF_MIN_QUALITY]) {
        const out = await resized.jpeg({ quality }).buffer();
        if (fitsDataUrl(out.byteLength) || quality === REF_MIN_QUALITY)
          return { base64: out.toString("base64"), mimetype: "image/jpeg" };
      }
      return original;
    });
  } catch {
    return original;
  }
};
