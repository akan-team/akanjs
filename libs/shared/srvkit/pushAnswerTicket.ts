import { jwtSign, jwtVerify } from "@libs/util/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import { purposeSecret } from "./purposeSecret";

export interface PushAnswerClaims {
  pushId: string;
  userId: string;
  sessionId: string;
  buttons: string;
  data: Record<string, string>;
}

/**
 * What a push carries for its buttons, so that a device answers without its app: whoever holds one answers that one push
 * as `userId` until its time is over, and does nothing else. It is worth nothing once the session the device registered
 * with has ended, which the caller asks (`UserService.isSignedInOn`).
 */
export class PushAnswerTicket {
  static readonly longestDays = 3;
  //? Google and Apple take 4 KB for a push, and a longer one would leave no room for its text.
  static readonly maxChars = 1_200;
  static readonly #purpose = "pushAnswer";

  /** Null when the push's own data is too long to travel twice. */
  static async sign({ pushId, userId, sessionId, buttons, data }: PushAnswerClaims, jwtSecret: string, until?: Date) {
    const longest = dayjs().add(PushAnswerTicket.longestDays, "day");
    const expiresAt = until && longest.isAfter(until) ? dayjs(until) : longest;
    const secret = purposeSecret(PushAnswerTicket.#purpose, jwtSecret);
    const ticket = await jwtSign({ sub: userId, sid: sessionId, buttons, data }, secret, { expiresAt, jwtId: pushId });
    return ticket.length > PushAnswerTicket.maxChars ? null : ticket;
  }

  static async open(ticket: string, jwtSecret: string): Promise<(PushAnswerClaims & { expireAt: Dayjs }) | null> {
    try {
      const { jti, sub, sid, buttons, data, exp } = (await jwtVerify(
        ticket,
        purposeSecret(PushAnswerTicket.#purpose, jwtSecret),
      )) as { jti?: string; sub?: string; sid?: string; exp?: number } & Partial<PushAnswerClaims>;
      if (!jti || !sub || !sid || !buttons || !data || !exp) return null;
      return { pushId: jti, userId: sub, sessionId: sid, buttons, data, expireAt: dayjs(exp * 1_000) };
    } catch {
      return null;
    }
  }
}
