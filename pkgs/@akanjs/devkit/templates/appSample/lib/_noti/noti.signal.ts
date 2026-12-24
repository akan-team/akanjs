import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { endpoint, internal } from "akanjs/signal";

import * as srv from "../srv";

// ===== noti.signal.ts =====
// Convention: <module>.signal.ts for a pure service module.
// Extends endpoint(srv.<module>, ...) — the calls a client may make, each with its own guards.
// It is empty while notifications live in the client store alone.
// Registered by akan sync into sig.ts barrel.

export class NotiInternal extends internal(srv.noti, () => ({})) {}

export class NotiEndpoint extends endpoint(srv.noti, () => ({})) {}

// ---- Expandable additional fields: ----
// The guard says who may call, and .with() hands the caller's own id: never take a user id from the client.
//   history: query([String], { guards: [SignedIn] })
//     .with(CurrentUserId)
//     .exec(async function (userId) {
//       return await this.notiService.getHistory(userId);
//     }),
// SignedIn and CurrentUserId are in srvkit/; getHistory is a method you add to noti.service.ts.
`;
}
