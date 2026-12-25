import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "new.tsx",
    content: `import { type cnst, fetch, Task, usePage } from "@apps/${dict.appName}/client";
import { jellyButtonRecipe } from "@apps/${dict.appName}/ui";
import { page } from "akanjs/client";
import { Link, Load } from "akanjs/ui";

export default page().render(() => {
  const { l } = usePage();
  const taskForm: Partial<cnst.Task> = { status: "todo" };

  return (
    <main className="mx-auto max-w-2xl px-6 py-8">
      <div className="mb-6">
        <Link href="/task" className={jellyButtonRecipe({ variant: "ghost", size: "sm" })}>
          {l("task.taskBackToTasks")}
        </Link>
      </div>
      <div className="mb-6">
        <h1 className="text-4xl font-black text-foreground">{l("task.taskNewTitle")}</h1>
        <p className="mt-1 text-sm text-foreground/60">{l("task.taskNewDesc")}</p>
      </div>
      <div className="jelly-glass rounded-box p-6">
        <Load.Edit slice={fetch.slice.taskInPublic} edit={taskForm} type="form" onCancel="back" onSubmit="/task">
          <Task.Template.General />
        </Load.Edit>
      </div>
    </main>
  );
});
`,
  };
}
