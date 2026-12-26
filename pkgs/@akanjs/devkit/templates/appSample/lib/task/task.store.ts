import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { store } from "akanjs/store";

import { fetch, msg, sig } from "../useClient";

export class TaskStore extends store(sig.task, () => ({})) {
  async startTask(taskId: string) {
    msg.loading("task.startTaskLoading", { key: "startTask" });
    const task = await fetch.startTask(taskId);
    msg.success("task.startTaskSuccess", { key: "startTask" });
    this.setTask(task);
  }

  async completeTask(taskId: string) {
    msg.loading("task.completeTaskLoading", { key: "completeTask" });
    const task = await fetch.completeTask(taskId);
    msg.success("task.completeTaskSuccess", { key: "completeTask" });
    this.setTask(task);
  }
}
`;
}
