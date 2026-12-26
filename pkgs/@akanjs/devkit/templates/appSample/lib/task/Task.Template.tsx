import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "Task.Template.tsx",
    content: `"use client";
import { st, usePage } from "@apps/${dict.appName}/client";
import { cn } from "akanjs/client";
import { Field, Layout } from "akanjs/ui";

interface GeneralProps {
  className?: string;
}

export const General = ({ className }: GeneralProps) => {
  const taskForm = st.use.taskForm();
  const { l } = usePage();

  return (
    <Layout.Template className={cn("flex flex-col gap-4", className)}>
      <Field.Text
        label={l("task.title")}
        desc={l("task.title.desc")}
        value={taskForm.title}
        onChange={st.do.setTitleOnTask}
      />
      <Field.TextArea
        label={l("task.content")}
        desc={l("task.content.desc")}
        value={taskForm.content}
        onChange={st.do.setContentOnTask}
      />
    </Layout.Template>
  );
};
`,
  };
}
