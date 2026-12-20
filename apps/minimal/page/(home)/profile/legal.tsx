import { appCard, appNavClass, Screen } from "@apps/minimal/ui";
import { page } from "akanjs/client";
import { Layout } from "akanjs/ui";
import { AiOutlineFileProtect } from "react-icons/ai";

export default page()
  .config({ topInset: 48, transition: "stack" })
  .render(() => (
    <Screen className="px-5 pb-8">
      <Layout.Navbar className={appNavClass} back>
        <div className="font-semibold">Legal info</div>
      </Layout.Navbar>
      <section className="pt-5">
        <div className={appCard(undefined, "rounded-[2rem] p-5")}>
          <AiOutlineFileProtect className="text-4xl text-primary" />
          <h1 className="mt-4 text-2xl font-bold">Trust and safety</h1>
          <p className="mt-2 text-sm leading-6 text-foreground/50">
            Review the terms and privacy standards you need to use the service in one place.
          </p>
        </div>
        <div className="mt-5 space-y-3">
          {["Terms of service", "Privacy policy", "Location policy", "Open source licenses"].map((item) => (
            <div className={appCard(undefined, "rounded-3xl p-4")} key={item}>
              <p className="font-semibold">{item}</p>
              <p className="mt-1 text-sm text-foreground/50">Updated May 2026</p>
            </div>
          ))}
        </div>
      </section>
    </Screen>
  ));
