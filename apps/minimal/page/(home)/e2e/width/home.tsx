import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none" })
  .render(() => (
    <main>
      <StackProbe name="width-home" />
      {Array.from({ length: 60 }, (_, idx) => (
        <p key={idx} className="p-3">
          {`Row ${idx}`}
        </p>
      ))}
    </main>
  ));
