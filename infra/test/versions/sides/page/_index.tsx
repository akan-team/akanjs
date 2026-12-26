import { fetch, Parcel } from "@apps/sides/client";
import { page } from "akanjs/client";

export default page().render(() => {
  const { parcelInitOnShelf } = fetch.initParcelOnShelf("front");
  return (
    <main id="home">
      <Parcel.Zone.Shelf init={parcelInitOnShelf} />
    </main>
  );
});
