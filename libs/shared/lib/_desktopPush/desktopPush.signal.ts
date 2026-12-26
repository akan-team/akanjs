import { DesktopDevice, DesktopInbox } from "@libs/shared/srvkit";
import { ID } from "akanjs/base";
import { endpoint, internal } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class DesktopPushInternal extends internal(srv.desktopPush, () => ({})) {}

//? The budgets count an address, and a whole office's desktops come back from one address when the server restarts.
export class DesktopPushEndpoint extends endpoint(srv.desktopPush, ({ pubsub, message }) => ({
  desktopMessages: pubsub(cnst.DesktopMessage, { guards: [DesktopDevice], mcp: false })
    .room("userId", ID)
    .room("token", String),
  waitingDesktopMessages: message([cnst.DesktopMessage], {
    guards: [DesktopDevice],
    mcp: false,
    rateLimit: { calls: 6_000 },
  })
    .msg("userId", ID)
    .msg("token", String)
    .exec(async function (userId, token) {
      return await this.desktopPushService.listWaiting(userId, token);
    }),
  confirmDesktopMessages: message(Boolean, { guards: [DesktopDevice], mcp: false, rateLimit: { calls: 6_000 } })
    .msg("userId", ID)
    .msg("token", String)
    .msg("messageIds", [String], { maxItems: DesktopInbox.maxWaiting })
    .exec(async function (userId, token, messageIds) {
      return await this.desktopPushService.confirm(userId, token, messageIds);
    }),
})) {}
