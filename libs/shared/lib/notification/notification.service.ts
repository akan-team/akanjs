import { PushAnswerTicket, type PushOutcome, type PushPayload, PushPictureTicket } from "@libs/shared/srvkit";
import { hashToken, PushNotificationServer, type PushTarget } from "@libs/util/srvkit";
import { dayjs, getApiPrefix } from "akanjs/base";
import { parseAkanI18nEnv } from "akanjs/common";
import { DictionaryLookup } from "akanjs/dictionary";
import { serve } from "akanjs/service";

import type { DesktopTarget } from "../_desktopPush/desktopPush.service";
import type * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";
import type * as srv from "../srv";

type BadgeCounter = (userIds: string[]) => Promise<Map<string, number>>;

/** A button pressed in a notification while the app was closed. `button` and `text` are whatever the device sent. */
export interface PushAnswer {
  userId: string;
  button: string;
  /** What was typed, null at a button that takes no text. */
  text: string | null;
  /** The push's own, as `push()` got it. */
  data: Record<string, string>;
}

type PushAnswerHandler = (answer: PushAnswer) => Promise<unknown>;

interface PushTokenOwner {
  ownerId: string;
  provider: cnst.PushProvider["value"];
  platform: cnst.DevicePlatform["value"];
  draws?: string[];
  sessionId?: string | null;
}

export class NotificationService extends serve(db.notification, ({ service, plug, use }) => ({
  fileService: service<srv.FileService>(),
  privFileService: service<srv.PrivFileService>(),
  userService: service<srv.UserService>(),
  pushLogService: service<srv.PushLogService>(),
  desktopPushService: service<srv.DesktopPushService>(),
  pushNotificationServer: plug(PushNotificationServer),
  jwtSecret: use<string>(),
})) {
  // `fewer` keeps only what the person has to act on. Every other level is silenced for that setting.
  private static readonly levelsSurvivingFewer: cnst.NotiLevel["value"][] = ["actionRequired", "essential"];
  private static readonly megaphonePageSize = 500;
  private static readonly answerMaxChars = 4_000;
  private static readonly buttonMaxChars = 64;
  //? What a phone or a browser draws. An SVG can hold a script, so its address never goes out.
  private static readonly pictureTypes = new Set(["png", "jpeg", "gif", "webp", "heic", "heif", "avif"]);

  private dictionaryLookup: DictionaryLookup | null = null;
  private badgeCounter: BadgeCounter | null = null;
  private readonly answerHandlers = new Map<string, PushAnswerHandler>();

  /** Hands over the app's count of what each person has not read, which `push` and `syncBadgeOfUser` put on iPhones and desktops. */
  useBadgeCounter(badgeCounter: BadgeCounter | null) {
    this.badgeCounter = badgeCounter;
  }

  /**
   * Takes the buttons of a set while the app is closed, by the name `push()` gives as `buttons`. Until a set has a
   * handler here, its buttons open the app. A handler acts for `userId` as an endpoint does: it checks what that person
   * may do, passes over a button it does not know, and what it throws is told on the device. It runs once for one push.
   */
  useAnswers(handlers: Record<string, PushAnswerHandler>) {
    for (const [buttons, handler] of Object.entries(handlers)) this.answerHandlers.set(buttons, handler);
  }

  async isAnswerable(ticket: string) {
    const claims = await PushAnswerTicket.open(ticket, this.jwtSecret);
    return !!claims && (await this.userService.isSignedInOn(claims.userId, claims.sessionId));
  }

  async answerPush(ticket: string, button: string, text: string | null = null) {
    const claims = await PushAnswerTicket.open(ticket, this.jwtSecret);
    if (!claims) throw new Err.Forbidden("notification.error.answerOver");
    const isWellFormed = button && button.length <= NotificationService.buttonMaxChars;
    if (!isWellFormed || (text && text.length > NotificationService.answerMaxChars))
      throw new Err("notification.error.answerMalformed");
    const { pushId, userId, buttons, data, expireAt } = claims;
    const handler = this.answerHandlers.get(buttons);
    if (!handler) throw new Err("notification.error.answerUnheard", undefined, { statusCode: 503 });
    const slot = `${pushId}:${userId}`;
    const digest = hashToken(JSON.stringify([button, text]));
    const earlier = await this.notificationModel.takeAnswer(slot, digest, expireAt);
    if (earlier && earlier.digest !== digest) throw new Err.Conflict("notification.error.answeredOtherwise");
    if (earlier && !earlier.isDone) throw new Err("notification.error.answerRunning", undefined, { statusCode: 425 });
    if (earlier) return true;
    try {
      await handler({ userId, button, text, data });
    } catch (error) {
      await this.notificationModel.dropAnswer(slot).catch((lost: unknown) => this.warnUnkept(lost));
      throw error;
    }
    await this.notificationModel.keepAnswer(slot, digest, expireAt).catch((lost: unknown) => this.warnUnkept(lost));
    return true;
  }

  //? The device hears how the handler ended, also when that could not be remembered.
  private warnUnkept(error: unknown) {
    this.logger.warn(`How a push answer ended is not remembered: ${String(error)}`);
  }

  //? One for each device, with the session that device registered on. A device that does not answer itself, or one the
  //? server cannot tell when to stop trusting, gets none, and its buttons open the app.
  private async ticketsOf({ buttons, data = {}, expireAt }: PushPayload, tokenOwners: Map<string, PushTokenOwner>) {
    const tickets = new Map<string, string>();
    if (!buttons || !this.answerHandlers.has(buttons)) return tickets;
    const pushId = crypto.randomUUID();
    await Promise.all(
      [...tokenOwners].map(async ([token, { ownerId, sessionId, draws }]) => {
        if (!sessionId || !draws?.includes("answers") || !draws.includes(`buttons:${buttons}`)) return;
        const claims = { pushId, userId: ownerId, sessionId, buttons, data };
        const ticket = await PushAnswerTicket.sign(claims, this.jwtSecret, expireAt);
        if (ticket) tickets.set(token, ticket);
      }),
    );
    return tickets;
  }

  //? A push holds 4 KB and names the address up to three times, and a storage's own can take 1,500 letters.
  private static readonly pictureUrlMaxChars = 600;

  private static isPicture(mimetype: string) {
    const [kind, type = ""] = mimetype.toLowerCase().split("/");
    return kind === "image" && NotificationService.pictureTypes.has(type);
  }

  private async pictureUrlOf({ image, imageUrl, expireAt }: PushPayload) {
    if (!image) return imageUrl;
    const id = typeof image === "string" ? image : image.id;
    const url = await this.signedPictureUrl(id, expireAt).catch((error: unknown) => {
      this.logger.warn(`The picture of a push failed: ${String(error)}`);
      return null;
    });
    if (!url) this.logger.warn(`A push goes without its picture: ${id} is no stored picture.`);
    return url ?? undefined;
  }

  private async signedPictureUrl(id: string, expireAt?: Date) {
    const file = await this.fileService.loadFile(id);
    if (file) return NotificationService.isPicture(file.mimetype) ? file.url : null;
    const privFile = await this.privFileService.loadPrivFile(id);
    if (!privFile || privFile.status !== "active" || !NotificationService.isPicture(privFile.mimetype)) return null;
    const until = PushPictureTicket.endOf(expireAt);
    const own = this.privFileService.signReadUrl(privFile, until.diff(dayjs(), "second"));
    if (own && own.length <= NotificationService.pictureUrlMaxChars) return own;
    const ticket = await PushPictureTicket.sign(privFile.id, this.jwtSecret, until);
    return `${getApiPrefix()}/notification/pushPicture/${ticket}`;
  }

  async servePushPicture(ticket: string) {
    const id = await PushPictureTicket.open(ticket, this.jwtSecret);
    const privFile = id && (await this.privFileService.loadPrivFile(id));
    if (!privFile || !NotificationService.isPicture(privFile.mimetype))
      throw new Err("notification.error.pictureOver", undefined, { statusCode: 404 });
    return new Response(await this.privFileService.readData(privFile), {
      headers: {
        "content-type": privFile.mimetype,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  }

  /**
   * Whether one person's own settings accept one notification. Static so the rule can be read and tested
   * without a push adaptor: with no APNs or firebase credentials a send is a no-op, which proves nothing about
   * who would have been reached.
   */
  static accepts(notiInfo: db.NotiInfo | cnst.NotiInfo | undefined, level: cnst.NotiLevel["value"], now = dayjs()) {
    if (!notiInfo) return false;
    if (notiInfo.setting === "block" || notiInfo.setting === "disagree") return false;
    if (notiInfo.setting === "fewer" && !NotificationService.levelsSurvivingFewer.includes(level)) return false;
    if (notiInfo.pauseUntil && dayjs(notiInfo.pauseUntil).isAfter(now)) return false;
    return notiInfo.deviceTokens.length > 0;
  }

  private resolveContent({ content, contentKey }: PushPayload) {
    if (content) return content;
    if (!contentKey) return "";
    this.dictionaryLookup ??= new DictionaryLookup(parseAkanI18nEnv().defaultLocale);
    return this.dictionaryLookup.text(contentKey) ?? "";
  }

  /**
   * The one place a recipient's own preference is read, so every caller — a chat message, a ticket transition,
   * a wiki mention — is spared knowing about it. No Notification document is written; each addressed member gets a
   * `pushLog` row instead, before the gate, so what a muted or deviceless person was told is still theirs to read.
   */
  async push(userIds: (string | null | undefined)[], payload: PushPayload): Promise<PushOutcome> {
    const addressedIds = [...new Set(userIds)].filter((id): id is string => !!id);
    const uniqueIds =
      payload.level === "advertise" ? await this.userService.pickAdvertisable(addressedIds) : addressedIds;
    const outcome: PushOutcome = { targetUserIds: [], tokenNum: 0, successCount: 0, prunedTokens: [] };
    if (!uniqueIds.length) return outcome;
    const notiInfos = await this.userService.listNotiInfosOfUsers(uniqueIds);
    if (payload.isRecorded !== false) {
      const memberIds = notiInfos.map(({ id }) => id);
      await this.pushLogService
        .logPushes(memberIds, payload, this.resolveContent(payload))
        .catch((error: unknown) => this.logger.warn(`Push log write failed: ${String(error)}`));
    }
    const now = dayjs();
    const tokenOwners = new Map<string, PushTokenOwner>();
    for (const { id, notiInfo } of notiInfos) {
      if (!NotificationService.accepts(notiInfo, payload.level, now)) continue;
      outcome.targetUserIds.push(id);
      for (const { token, provider, platform, draws, sessionId } of notiInfo?.deviceTokens ?? [])
        tokenOwners.set(token, { ownerId: id, provider, platform, draws, sessionId });
    }
    outcome.tokenNum = tokenOwners.size;
    if (!tokenOwners.size) return outcome;

    const message = {
      title: payload.title,
      subtitle: payload.subtitle,
      body: this.resolveContent(payload),
      url: payload.url,
      webUrl: payload.webUrl,
      tag: payload.tag,
      group: payload.group,
      sound: payload.sound,
      imageUrl: await this.pictureUrlOf(payload),
      conversationTitle: payload.conversationTitle,
      expireAt: payload.expireAt,
      sender: payload.sender,
      buttons: payload.buttons,
      data: payload.data,
    };
    const badgeOf = payload.badge === undefined ? await this.countBadges(tokenOwners) : new Map<string, number>();
    const tickets = await this.ticketsOf(payload, tokenOwners);
    const targetsByBadge = new Map<number | undefined, PushTarget[]>();
    const desktops: DesktopTarget[] = [];
    for (const [token, { ownerId, provider, platform, draws }] of tokenOwners) {
      const badge = payload.badge ?? (NotificationService.isBadged(provider) ? badgeOf.get(ownerId) : undefined);
      if (provider === "akan") desktops.push({ userId: ownerId, token, badge });
      else {
        const target = { token, provider, platform, draws, ticket: tickets.get(token) };
        targetsByBadge.set(badge, [...(targetsByBadge.get(badge) ?? []), target]);
      }
    }
    const [desktopNum, results] = await Promise.all([
      desktops.length ? this.desktopPushService.send(desktops, message) : 0,
      Promise.all(
        [...targetsByBadge].map(([badge, targets]) =>
          this.pushNotificationServer.sendEach(targets, { ...message, badge }),
        ),
      ),
    ]);
    const invalidTokens = results.flatMap((result) => result.invalidTokens);
    outcome.successCount = results.reduce((sum, { successCount }) => sum + successCount, desktopNum);
    outcome.prunedTokens = invalidTokens;
    // Grouped by owner and written in one batch: removing dead tokens one by one would race and drop each other's removals.
    const deadTokensByOwner = new Map<string, string[]>();
    for (const token of invalidTokens) {
      const ownerId = tokenOwners.get(token)?.ownerId;
      if (ownerId) deadTokensByOwner.set(ownerId, [...(deadTokensByOwner.get(ownerId) ?? []), token]);
    }
    this.dropDeadTokens(deadTokensByOwner);
    return outcome;
  }

  private static isBadged(provider: cnst.PushProvider["value"]) {
    return provider === "apns" || provider === "akan";
  }

  private dropDeadTokens(deadTokensByOwner: Map<string, string[]>) {
    if (!deadTokensByOwner.size) return;
    void this.userService
      .subNotiDeviceTokensOfUsers(deadTokensByOwner)
      .catch((error: unknown) => this.logger.warn(`Dead push tokens were not removed: ${String(error)}`));
  }

  private async countBadges(tokenOwners: Map<string, PushTokenOwner>) {
    const badgedOwners = [...tokenOwners.values()].filter(({ provider }) => NotificationService.isBadged(provider));
    const ownerIds = [...new Set(badgedOwners.map(({ ownerId }) => ownerId))];
    if (!this.badgeCounter || !ownerIds.length) return new Map<string, number>();
    return await this.badgeCounter(ownerIds).catch((error: unknown) => {
      this.logger.warn(`Badge count failed, pushing without one: ${String(error)}`);
      return new Map<string, number>();
    });
  }

  /**
   * Puts a person's current count on the app icon of their iPhones and desktops without showing anything. An icon keeps
   * the number the last push named, so an app calls this once the person has read something, or it only ever goes up.
   */
  async syncBadgeOfUser(userId: string) {
    if (!this.badgeCounter) return null;
    const [row] = await this.userService.listNotiInfosOfUsers([userId]);
    const { setting, deviceTokens = [] } = row?.notiInfo ?? {};
    if (setting === "block" || setting === "disagree") return null;
    const targets = deviceTokens.filter(({ provider }) => provider === "apns");
    const desktops = deviceTokens.filter(({ provider }) => provider === "akan");
    if (!targets.length && !desktops.length) return null;
    const badge = (await this.badgeCounter([userId])).get(userId) ?? 0;
    if (desktops.length)
      await this.desktopPushService.sendBadge(desktops.map(({ token }) => ({ userId, token, badge })));
    const { invalidTokens } = await this.pushNotificationServer.sendBadge(targets, badge);
    if (invalidTokens.length) this.dropDeadTokens(new Map([[userId, invalidTokens]]));
    return badge;
  }

  // The megaphone: every active user, a page at a time, each through the same recipient gate as `push()`.
  async pushToAll(payload: PushPayload): Promise<PushOutcome> {
    const outcome: PushOutcome = { targetUserIds: [], tokenNum: 0, successCount: 0, prunedTokens: [] };
    for (let skip = 0; ; skip += NotificationService.megaphonePageSize) {
      const userIds = await this.userService.listActiveUserIds({ skip, limit: NotificationService.megaphonePageSize });
      const page = await this.push(userIds, payload);
      outcome.targetUserIds.push(...page.targetUserIds);
      outcome.tokenNum += page.tokenNum;
      outcome.successCount += page.successCount;
      outcome.prunedTokens.push(...page.prunedTokens);
      if (userIds.length < NotificationService.megaphonePageSize) break;
    }
    return outcome;
  }

  async sendPushNotification(notificationInput: db.NotificationInput) {
    if (notificationInput.type === "user" && !notificationInput.userId)
      throw new Err("notification.error.recipientRequired");
    const notification = await this.notificationModel.createNotification(notificationInput);
    const image = notification.image ? await this.fileService.getFile(notification.image) : null;
    const payload: PushPayload = {
      title: notification.title,
      content: notification.content,
      level: notification.level,
      url: notification.url,
      imageUrl: image?.url,
    };
    // A megaphone outlives the admin's request, so it runs on its own and the record is answered at once.
    if (notification.type === "all")
      void this.pushToAll(payload).catch((error: unknown) => this.logger.error(`Megaphone push failed: ${error}`));
    else await this.push([notification.userId], payload);
    return notification;
  }
}
