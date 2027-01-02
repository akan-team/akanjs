import { dayjs } from "akanjs/base";
import { clockOf, readBy } from "../../../akanjs/ui/namedClock";

const format = "YYYY-MM-DD HH:mm";
const asked = ["Europe/Berlin", "Asia/Seoul", "America/New_York"].flatMap((zone) =>
  ["2027-03-24T12:00:00Z", "2027-03-27T23:00:00Z", "2027-07-31T21:30:00Z"].map((at) => {
    const date = readBy(clockOf(zone), dayjs(at));
    const cuts = (["hour", "day", "month"] as const).map((unit) => date.startOf(unit).format(format));
    return [zone, date.format(format), ...cuts, date.isSame(dayjs(at), "day")].join(" ");
  }),
);
process.stdout.write(JSON.stringify(asked));
