import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { dayjs, enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

export class WorkHistoryAction extends enumOf("workHistoryAction", ["created", "started", "completed"] as const) {}

export class WorkHistory extends via((field) => ({
  action: field(WorkHistoryAction),
  at: field(Date, { default: () => dayjs() }),
  note: field(String, { default: "" }),
})) {}
`;
}
