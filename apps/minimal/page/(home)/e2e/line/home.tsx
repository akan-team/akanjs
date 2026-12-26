import { fetch } from "@apps/minimal/client";
import { LineProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";
import { Load } from "akanjs/ui";

export default page()
  .config({ transition: "none" })
  .render(async () => {
    const read = await fetch.benchEcho(`home-${Date.now()}`);
    const later = new Promise((resolve) => setTimeout(resolve, 150)).then(() => fetch.benchEcho(`late-${Date.now()}`));
    return (
      <LineProbe name="line-home" read={read} to="/e2e/line/next">
        <Load.Stream of={later} fallback={<p data-e2e="wait">loading</p>}>
          {(late) => <output data-e2e="late">{late}</output>}
        </Load.Stream>
      </LineProbe>
    );
  });
