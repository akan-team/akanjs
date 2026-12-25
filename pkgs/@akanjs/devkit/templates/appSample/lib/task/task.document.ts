import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { dayjs } from "akanjs/base";
import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";
import { Err } from "../dict";

export class TaskFilter extends from(cnst.Task, (filter) => ({
  query: {
    byStatus: filter()
      .arg("status", cnst.TaskStatus)
      .query((status) => ({ status })),
    dueBefore: filter()
      .arg("before", Date)
      .query((before, q) => ({ due: q.lte(before) })),
  },
  sort: {
    byDue: { due: 1 },
    newest: { createdAt: -1 },
  },
})) {}

export class Task extends by(cnst.Task) {
  start() {
    if (this.status !== "todo") throw new Err("task.error.cannotStartFromNonTodo");
    this.status = "inProgress";
    this.workHistory.push({ action: "started", at: dayjs(), note: "" });
    return this;
  }

  complete() {
    if (this.status !== "inProgress") throw new Err("task.error.cannotCompleteFromNonInProgress");
    this.status = "completed";
    this.workHistory.push({ action: "completed", at: dayjs(), note: "" });
    return this;
  }
}

export class TaskModel extends into(Task, TaskFilter, cnst.task, () => ({})) {}
`;
}
