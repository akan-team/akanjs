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
  const { own, specifier } = ownImportOf(dict.Model, ["Link"]);
  return {
    filename: "_index.tsx",
    content: `${FmtForm.importFrom([specifier, "fetch", "usePage"], dict.clientPath)}
import { ID } from "akanjs/base";
import { page } from "akanjs/client";
import { buttonRecipe, Link } from "akanjs/ui";

export default page()
  .param("${dict.model}Id", ID)
  .config({ transition: "none" })
  .head(({ ${dict.model}Id }) => (
    <>
      <title>{${dict.model}Id}</title>
      <meta name="description" content={${dict.model}Id} />
      <meta property="og:title" content={${dict.model}Id} />
      <meta property="og:description" content={${dict.model}Id} />
    </>
  ))
  .render(({ ${dict.model}Id }) => {
    const { l } = usePage();
${FmtForm.assign("    ", `const { ${dict.model}View }`, `fetch.view${dict.Model}`, [`${dict.model}Id`], ";")}
    return (
      <main className="container flex flex-col gap-4">
        <div className="flex items-center gap-4 text-lg font-bold">
${FmtForm.element({ tag: `${own}.Zone.View`, attrs: [`view={${dict.model}View}`] }, "          ")}
${FmtForm.openingTag({ tag: "Link", attrs: ["className={buttonRecipe()}", `href={\`/${dict.model}/\${${dict.model}Id}/edit\`}`] }, "          ")}
            {l("base.updateModel", { model: l("${dict.model}.modelName") })}
          </Link>
        </div>
      </main>
    );
  });
`,
  };
}
