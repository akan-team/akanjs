import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { endpoint, internal } from "akanjs/signal";

import * as srv from "../srv";

export class NotiInternal extends internal(srv.noti, () => ({})) {}

export class NotiEndpoint extends endpoint(srv.noti, () => ({})) {}
`;
}
