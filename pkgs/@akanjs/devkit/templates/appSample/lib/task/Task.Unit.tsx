import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "Task.Unit.tsx",
    content: `import { type cnst, usePage } from "@apps/${dict.appName}/client";
import { jellyButtonRecipe } from "@apps/${dict.appName}/ui";
import { cn, type ModelProps } from "akanjs/client";
import { badgeRecipe, Layout, Link } from "akanjs/ui";

interface CardProps extends ModelProps<"task", cnst.LightTask> {
  className?: string;
}

export const Card = ({ task, className, href }: CardProps) => {
  const { l } = usePage();
  const statusBadge = {
    todo: badgeRecipe({ variant: "default" }),
    inProgress: badgeRecipe({ variant: "primary" }),
    completed: badgeRecipe({ variant: "success" }),
  }[task.status];

  return (
    <Layout.Unit
      className={cn(
        "jelly-glass ease-jelly block rounded-box p-5 transition-transform duration-300 hover:-translate-y-0.5",
        className,
      )}
      href={href}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-semibold text-foreground">{task.title}</span>
        <span className={cn(statusBadge, "shrink-0")}>{l(\`taskStatus.\${task.status}\`)}</span>
      </div>
      {task.due && (
        <div className="mt-2 text-xs text-foreground/60">
          {l("task.taskDueLabel")} {task.due.toDate().toLocaleDateString()}
        </div>
      )}
    </Layout.Unit>
  );
};

export const Empty = () => {
  const { l } = usePage();
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <div className="text-lg text-foreground/40">{l("task.taskNoTasks")}</div>
      <Link href="/task/new">
        <button type="button" className={jellyButtonRecipe({ variant: "primary", size: "sm" })}>
          {l("task.taskCreateFirst")}
        </button>
      </Link>
    </div>
  );
};
`,
  };
}
