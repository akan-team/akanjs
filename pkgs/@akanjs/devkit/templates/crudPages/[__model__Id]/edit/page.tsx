import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../../../fmtForm";
import { ownImportOf } from "../../../ownImport";

interface Dict {
  Model: string;
  model: string;
  appName: string;
  clientPath: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const { own, specifier } = ownImportOf(dict.Model, ["Load"]);
  return {
    filename: "_index.tsx",
    content: `${FmtForm.importFrom([specifier, "fetch", "usePage"], dict.clientPath)}
import { ID } from "akanjs/base";
import { page } from "akanjs/client";
import { Load } from "akanjs/ui";

export default page()
  .param("${dict.model}Id", ID)
  .config({ transition: "none" })
  .render(({ ${dict.model}Id }) => {
    const { l } = usePage();
${FmtForm.assign("    ", `const { ${dict.model}Edit }`, `fetch.edit${dict.Model}`, [`${dict.model}Id`], ";")}
    return (
      <div className="container">
        <div className="m-4 mt-8 flex justify-between">
          <div className="flex items-center gap-2 text-xl text-primary">
            {l("base.updateModel", { model: l("${dict.model}.modelName") })}
          </div>
        </div>
        <Load.Edit
          className="flex flex-col items-center"
          slice={fetch.slice.${dict.model}InPublic}
          edit={${dict.model}Edit}
          type="form"
          onCancel="back"
          onSubmit="/${dict.model}"
        >
          <${own}.Template.General />
        </Load.Edit>
      </div>
    );
  });
`,
  };
}
