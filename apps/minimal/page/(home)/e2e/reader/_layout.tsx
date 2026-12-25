import { layout } from "akanjs/client";
import { Layout } from "akanjs/ui";

export default layout().render(({ children }) => (
  <>
    {children}
    <Layout.BottomTab
      label="Reader tabs"
      tabs={[
        { name: "List", href: "/e2e/reader/list" },
        { name: "Notes", href: "/e2e/reader/notes" },
      ]}
    />
  </>
));
