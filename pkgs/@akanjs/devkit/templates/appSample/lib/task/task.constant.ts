import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

import { WorkHistory } from "../__scalar/workHistory/workHistory.constant";

export class TaskStatus extends enumOf("taskStatus", ["todo", "inProgress", "completed"] as const) {}

export class TaskInput extends via((field) => ({
  title: field(String),
  content: field(String, { default: "" }),
})) {}

export class TaskObject extends via(TaskInput, (field) => ({
  status: field(TaskStatus, { default: "todo" }),
  due: field(Date).optional(),
  workHistory: field([WorkHistory]),
})) {}

export class LightTask extends via(TaskObject, ["title", "status", "due"] as const, (resolve) => ({})) {}

export class Task extends via(TaskObject, LightTask, (resolve) => ({})) {}

export class TaskInsight extends via(Task, (field) => ({})) {}
`;
}
