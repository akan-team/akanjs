import { Admin, PushTicket } from "@libs/shared/srvkit";
import { Any } from "akanjs/base";
import { endpoint, internal, Public, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class NotificationInternal extends internal(srv.notification, () => ({})) {}

export class NotificationSlice extends slice(
  srv.notification,
  // `mcp: { cru: false }`: a notification is content that goes out to readers; composing one is a console action.
  // `get: Admin`: the full record names the user it was addressed to, and the field is not secret — a public
  // read would tell anyone who was sent what.
  { guards: { root: Admin, get: Admin, cru: Admin }, mcp: { cru: false } },
  () => ({}),
) {}

export class NotificationEndpoint extends endpoint(srv.notification, ({ query, mutation }) => ({
  // `mcp: false`: an `all` notification reaches every active user's devices, and a push cannot be recalled.
  sendPushNotification: mutation(cnst.Notification, { guards: [Admin], mcp: false })
    .body("notificationInput", cnst.NotificationInput)
    .exec(async function (notificationInput) {
      return await this.notificationService.sendPushNotification(notificationInput);
    }),
  //? A phone posts it from its notification tray, where no page holds a session: the ticket alone says who answers. The
  //? budget counts an address, and a carrier puts a whole city's phones behind a few.
  answerPush: mutation(Boolean, { guards: [PushTicket], mcp: false, rateLimit: { calls: 6_000 } })
    .body("ticket", String)
    .body("button", String)
    .body("text", String, { nullable: true })
    .exec(async function (ticket, button, text) {
      return await this.notificationService.answerPush(ticket, button, text);
    }),
  //? A phone fetches it before it shows the push, with no session: the address alone says which picture and until when. The
  //? budget is `answerPush`'s.
  pushPicture: query(Any, {
    guards: [Public],
    mcp: false,
    rateLimit: { calls: 6_000 },
    errors: { 404: ["notification.error.pictureOver"] },
  })
    .param("ticket", String)
    .exec(async function (ticket) {
      return await this.notificationService.servePushPicture(ticket);
    }),
})) {}
