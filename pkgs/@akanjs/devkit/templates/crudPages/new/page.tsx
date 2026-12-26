import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../../fmtForm";
import { ownImportOf } from "../../ownImport";

interface Dict {
  Model: string;
  model: string;
  appName: string;
  clientPath: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const { own, specifier } = ownImportOf(dict.Model, ["Load"]);
  const form = `    const ${dict.model}Form: Partial<cnst.${dict.Model}> =`;
  return {
    filename: "_index.tsx",
    content: `${FmtForm.importFrom(["type cnst", "fetch", "usePage", specifier], dict.clientPath)}
import { page } from "akanjs/client";
import { Load } from "akanjs/ui";

export default page()
  .config({ transition: "none" })
  .render(() => {
    const { l } = usePage();
${FmtForm.fits(`${form} {};`) ? `${form} {};` : `${form}\n      {};`}
    return (
      <div className="container">
        <div className="m-4 mt-8 flex justify-between">
          <div className="flex items-center gap-2 text-xl text-primary">
            + {l("base.createModel", { model: l("${dict.model}.modelName") })}
          </div>
        </div>
        <Load.Edit
          className="flex flex-col items-center"
          slice={fetch.slice.${dict.model}InPublic}
          edit={${dict.model}Form}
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
