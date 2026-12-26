import { by, from, into, type SchemaOf } from "akanjs/document";

import * as cnst from "../cnst";

export class ParcelFilter extends from(cnst.Parcel, (filter) => ({
  query: {
    onShelf: filter()
      .arg("shelf", String)
      .query((shelf) => ({ shelf })),
    named: filter()
      .arg("text", String)
      .query((text, q) => q.search(text)),
  },
  sort: {},
})) {}

export class Parcel extends by(cnst.Parcel) {}

export class ParcelModel extends into(Parcel, ParcelFilter, cnst.parcel, () => ({})) {
  static override _onSchema(schema: SchemaOf<ParcelModel, Parcel>) {
    schema.index({ shelf: 1, createdAt: -1 }, { name: "parcel_shelf" });
  }
}
