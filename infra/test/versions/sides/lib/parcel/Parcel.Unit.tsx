import type { cnst } from "@apps/sides/client";
import { Link } from "akanjs/ui";

interface CardProps {
  parcel: cnst.LightParcel;
}
export const Card = ({ parcel }: CardProps) => {
  return (
    <Link className="parcel" href={`/parcel/${parcel.id}`}>
      {parcel.title} {parcel.count}
    </Link>
  );
};
