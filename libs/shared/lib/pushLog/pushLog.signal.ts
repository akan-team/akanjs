import { Self, User } from "@libs/shared/srvkit";
import { ID, Int } from "akanjs/base";
import { endpoint, internal, None, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class PushLogInternal extends internal(srv.pushLog, ({ cron }) => ({
  //? Bun.cron reads the process TZ, and the image pins /etc/localtime to Asia/Seoul, so this fires at 04:50 KST.
  purgeExpiredPushLogs: cron("50 4 * * *", { serverMode: "batch", lock: true }).exec(async function () {
    await this.pushLogService.purgeExpired();
  }),
})) {}

// `cru: false`: a row is written only by the push it records, for the person it was addressed to. `None`: a chat
// message's row holds its first lines, which are for nobody else, an administrator included.
export class PushLogSlice extends slice(
  srv.pushLog,
  { guards: { root: None, get: None, cru: false }, mcp: false },
  (init) => ({
    inSelf: init({ guards: [User], mcp: false })
      .with(Self)
      .exec(function (self) {
        return this.pushLogService.queryOfUser(self.id);
      }),
  }),
) {}

export class PushLogEndpoint extends endpoint(srv.pushLog, ({ query, mutation }) => ({
  unreadPushLogNumOfSelf: query(Int, { guards: [User], mcp: false })
    .with(Self)
    .exec(async function (self) {
      return await this.pushLogService.unreadPushLogNumOfUser(self.id);
    }),
  readPushLog: mutation(cnst.PushLog, {
    guards: [User],
    mcp: false,
    errors: { 403: ["pushLog.error.notRecipient"] },
  })
    .param("pushLogId", ID)
    .with(Self)
    .exec(async function (pushLogId, self) {
      return await this.pushLogService.readPushLog(pushLogId, self.id);
    }),
  readAllPushLogOfSelf: mutation(Boolean, { guards: [User], mcp: false })
    .with(Self)
    .exec(async function (self) {
      return await this.pushLogService.readAllPushLogOfUser(self.id);
    }),
})) {}
