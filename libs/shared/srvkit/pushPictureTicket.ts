import { jwtSign, jwtVerify } from "@libs/util/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import { purposeSecret } from "./purposeSecret";

/**
 * The address of one private picture for the phones a push goes to, where the storage signs none of its own: whoever holds
 * it sees that picture until its time is over, and nothing else.
 */
export class PushPictureTicket {
  static readonly #purpose = "pushPicture";
  static readonly #hours = 24;
  //? No object storage signs an address for longer.
  static readonly #longestDays = 7;

  /** As long as the push may still arrive; one that names no end counts as a day. */
  static endOf(expireAt?: Date): Dayjs {
    const [soonest, longest] = [dayjs().add(1, "minute"), dayjs().add(PushPictureTicket.#longestDays, "day")];
    const wanted = expireAt ? dayjs(expireAt) : dayjs().add(PushPictureTicket.#hours, "hour");
    if (wanted.isBefore(soonest)) return soonest;
    return wanted.isAfter(longest) ? longest : wanted;
  }

  static async sign(privFileId: string, jwtSecret: string, expiresAt: Dayjs) {
    return await jwtSign({ sub: privFileId }, purposeSecret(PushPictureTicket.#purpose, jwtSecret), { expiresAt });
  }

  static async open(ticket: string, jwtSecret: string): Promise<string | null> {
    try {
      const claims = await jwtVerify(ticket, purposeSecret(PushPictureTicket.#purpose, jwtSecret));
      const { sub, exp } = claims as { sub?: string; exp?: number };
      return sub && exp ? sub : null;
    } catch {
      return null;
    }
  }
}
