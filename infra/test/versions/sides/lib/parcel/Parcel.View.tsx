import type { cnst } from "@apps/sides/client";

interface GeneralProps {
  parcel: cnst.Parcel;
}
export const General = ({ parcel }: GeneralProps) => {
  return (
    <p id="parcel">
      {parcel.title} on {parcel.shelf}
    </p>
  );
};
