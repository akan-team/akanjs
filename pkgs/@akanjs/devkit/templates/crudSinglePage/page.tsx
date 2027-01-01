import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
  appName: string;
  clientPath: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const { own, specifier } = ownImportOf(dict.Model, ["Model"]);
  return {
    filename: "_index.tsx",
    content: `${FmtForm.importFrom([specifier, "fetch", "usePage"], dict.clientPath)}
import { page } from "akanjs/client";
import { buttonRecipe, Model } from "akanjs/ui";

export default page()
  .config({ transition: "none" })
  .render(() => {
    const { l } = usePage();
${FmtForm.assign("    ", `const { ${dict.model}InitInPublic }`, `fetch.init${dict.Model}InPublic`, [], ";")}
    return (
      <main>
        <div className="flex animate-fadeIn items-center gap-4 px-4 pt-4">
${FmtForm.wrap("          ", '<h1 className="text-lg font-bold md:text-4xl">', `{l("${dict.model}.modelName")}`, "</h1>")}
          <Model.New
            trigger={
              <button type="button" className={buttonRecipe({ size: "sm", variant: "ghost" })}>
                {l("base.new")}
              </button>
            }
            slice={fetch.slice.${dict.model}InPublic}
            renderTitle="id"
          >
            <${own}.Template.General />
          </Model.New>
        </div>
        <${own}.Zone.Card
          className="mt-2 grid w-full animate-fadeIn grid-cols-1 justify-center gap-4 md:grid-cols-2 xl:grid-cols-3"
          init={${dict.model}InitInPublic}
        />
      </main>
    );
  });
`,
  };
}
