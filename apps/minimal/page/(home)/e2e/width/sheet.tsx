import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";
import { Layout } from "akanjs/ui";

export default page()
  .config({ transition: { base: "bottomUp", lg: "stack" }, topInset: 48 })
  .render(() => (
    <>
      <Layout.Navbar title="Sheet" back backFallback="/e2e/width/home" />
      <StackProbe name="width-sheet" />
    </>
  ));
