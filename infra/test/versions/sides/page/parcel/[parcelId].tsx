import { fetch, Parcel } from "@apps/sides/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("parcelId", ID)
  .render(({ parcelId }) => {
    const { parcelView } = fetch.viewParcel(parcelId);
    return (
      <main id="one">
        <Parcel.Zone.View view={parcelView} />
      </main>
    );
  });
