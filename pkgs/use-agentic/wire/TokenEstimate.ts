import type { MessageAttachment, WireToolResult } from "./types";

export class TokenEstimate {
  /**
   * What one inlined picture costs a turn. A provider bills a picture by its pixels after its own downscale, not by
   * its bytes — Anthropic lands near 1,600 tokens and OpenAI's high-detail tiles under that — so counted as base64
   * a 300KB screenshot reads as 100k tokens and compacts itself out of the very task it was attached to.
   */
  static readonly image = 1_600;

  static ofResult(result: WireToolResult): number {
    const { attachments, images } = TokenEstimate.blanked(result.attachments);
    const chars = JSON.stringify(images ? { ...result, attachments } : result).length;
    return Math.ceil(chars / 4) + images * TokenEstimate.image;
  }

  static blanked(attachments: MessageAttachment[] | undefined): {
    attachments: MessageAttachment[] | undefined;
    images: number;
  } {
    const images = attachments?.filter(TokenEstimate.#isInlinedImage).length ?? 0;
    if (!images) return { attachments, images };
    return {
      attachments: attachments?.map((attachment) =>
        TokenEstimate.#isInlinedImage(attachment) ? { ...attachment, data: "" } : attachment,
      ),
      images,
    };
  }

  static #isInlinedImage(attachment: MessageAttachment): boolean {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- a restored or host-built attachment can arrive untyped
    return !!attachment.data && !!attachment.mimeType?.startsWith("image/");
  }
}
