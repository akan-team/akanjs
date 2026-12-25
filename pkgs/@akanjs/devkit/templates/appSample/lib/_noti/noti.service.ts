import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { serve } from "akanjs/service";

export class NotiService extends serve("noti" as const, () => ({})) {}
`;
}
