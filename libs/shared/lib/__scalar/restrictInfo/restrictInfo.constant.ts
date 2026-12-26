import { type Dayjs, dayjs } from "akanjs/base";
import { via } from "akanjs/constant";

export class RestrictInfo extends via((field) => ({
  until: field(Date).optional(), // empty for a restriction that lasts until an administrator lifts it
  reason: field(String),
})) {
  static isOver({ until }: { until?: Dayjs | null }) {
    return !!until && !dayjs(until).isAfter(dayjs());
  }
}
