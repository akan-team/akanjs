import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ParcelStore extends store(sig.parcel, () => ({
  sent: 0,
})) {
  async addToShelf(title: string, shelf: string) {
    await fetch.createParcel({ title, shelf, status: "waiting", tags: [], weights: new Map(), stops: [] } as never);
    this.set({ sent: this.get().sent + 1 });
  }
}
