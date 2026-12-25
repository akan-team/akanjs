import { makePageProto, registerClientRuntime, Translator } from "akanjs/client";
import { ConstantRegistry, via } from "akanjs/constant";
import { type ClientSignal, FetchClient } from "akanjs/fetch";
import type { SerializedEndpoint, SerializedSignal } from "akanjs/signal";
import { store, StoreRegistry } from "akanjs/store";
import { useState } from "react";

class TaskInput extends via((field) => ({ title: field(String) })) {}
class TaskObject extends via(TaskInput, (field) => ({ due: field(Date).optional() })) {}
class LightTask extends via(TaskObject, ["title", "due"] as const, () => ({})) {}
export class Task extends via(TaskObject, LightTask, () => ({})) {}
class TaskInsight extends via(Task, () => ({})) {}
ConstantRegistry.buildModel("task", TaskInput, TaskObject, Task, LightTask, TaskInsight, {});

const taskIdArg = { type: "param", refName: "ID", name: "taskId" } as const;
const titleArg = { type: "body", refName: "String", name: "title" } as const;
const full = { refName: "task", modelType: "full" } as const;
const endpoint: { [key: string]: SerializedEndpoint } = {
  renameTask: { type: "mutation", args: [taskIdArg, titleArg], returns: full },
  taskTitles: { type: "query", args: [], returns: { refName: "String", arrDepth: 1 } },
  nudgeTask: { type: "message", args: [taskIdArg], returns: { refName: "Boolean" } },
};
const signal: { [refName: string]: SerializedSignal } = {
  task: { prefix: "task", slice: { "": { args: [] } }, endpoint },
};

const wordsOf = (rename: string, save: string, taken: string) =>
  ({ task: { rename: { t: rename }, save: { t: save }, error: { nameTaken: { t: taken } } } }) as never;
Translator.seed("en", wordsOf("Name", "Save", "This name is taken."));
Translator.seed("ko", wordsOf("이름", "저장", "이미 쓰는 이름입니다."));

interface TaskFetch {
  renameTask: (taskId: string, title: string) => Promise<Task>;
  taskTitles: () => Promise<string[]>;
  nudgeTask: (taskId: string) => void;
}
const { fetch: clientFetch, sig } = FetchClient.build<{ fetch: TaskFetch }>({}, signal);
export const { fetch, usePage, Err } = registerClientRuntime({
  ...makePageProto({}),
  fetch: clientFetch,
  sig,
} as never) as unknown as {
  fetch: TaskFetch;
  usePage: () => { lang: string; path: string; l: (key: string) => string };
  Err: new (key: string) => Error;
};

class TaskStore extends store((sig as { task: ClientSignal<"task"> }).task, () => ({
  renamed: 0,
  titles: [] as string[],
})) {
  async renameTask(taskId: string, title: string) {
    await fetch.renameTask(taskId, title);
    this.set({ renamed: (this.get() as { renamed: number }).renamed + 1 });
  }
  async readTitles() {
    this.set({ titles: await fetch.taskTitles() });
  }
}
StoreRegistry.register(TaskStore);
class RootStore extends StoreRegistry.merge("taskApp", TaskStore) {}
export const st = StoreRegistry.build(RootStore);

export const Rename = ({ taskId }: { taskId: string }) => {
  const { l } = usePage();
  const [title, setTitle] = useState("");
  const renamed = st.use.renamed();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void st.do.renameTask(taskId, title);
      }}
    >
      <label>
        {l("task.rename")} <input value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <button type="submit">{l("task.save")}</button>
      <output>{renamed}</output>
    </form>
  );
};
