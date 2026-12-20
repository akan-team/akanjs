import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";

interface Dict {
  Model: string;
  model: string;
  sysName: string;
  sysType: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const { Model, model } = dict;
  const remove = {
    tag: "Model.Remove",
    attrs: [`className="flex items-center gap-1"`, `modelId={${model}Id}`, `slice={fetch.slice.${model}}`],
  };
  return {
    filename: `${Model}.Util.tsx`,
    content: `"use client";
${FmtForm.importFrom(["fetch", "usePage"], `@${dict.sysType}s/${dict.sysName}/client`)}
import { Model } from "akanjs/ui";
import { BiTrash } from "react-icons/bi";

interface RemoveProps {
  ${model}Id: string;
}
export const Remove = ({ ${model}Id }: RemoveProps) => {
  const { l } = usePage();
  return (
${FmtForm.openingTag(remove, "    ")}
      <BiTrash /> {l("base.remove")}
    </Model.Remove>
  );
};
`,
  };
}
