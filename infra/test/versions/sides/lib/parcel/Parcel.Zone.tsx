"use client";
import { type cnst, fetch, Parcel, st } from "@apps/sides/client";
import type { ClientInit, ClientView } from "akanjs/fetch";
import { Load } from "akanjs/ui";
import { useEffect } from "react";

interface ShelfProps {
  init: ClientInit<"parcel", cnst.LightParcel>;
}
export const Shelf = ({ init }: ShelfProps) => {
  return (
    <div id="shelf">
      <Load.Units init={init} renderItem={(parcel) => <Parcel.Unit.Card key={parcel.id} parcel={parcel} />} />
    </div>
  );
};

interface ViewProps {
  view: ClientView<"parcel", cnst.Parcel>;
}
export const View = ({ view }: ViewProps) => {
  return <Load.View view={view} renderView={(parcel) => <Parcel.View.General parcel={parcel} />} />;
};

export const Tally = () => {
  const sent = st.use.sent();
  return <p id="tally">{sent}</p>;
};

export const Hands = () => {
  const sent = st.use.sent();
  useEffect(() => {
    Object.assign(window, { sides: { fetch, st } });
  }, []);
  return (
    <button id="add" type="button" onClick={() => void st.do.addToShelf(`pressed ${sent}`, "front")}>
      sent {sent}
    </button>
  );
};
