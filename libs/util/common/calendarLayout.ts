import { TimeSpan } from "./timeSpan";

export interface CalendarLayoutEvent {
  id: string;
  startAt: Date;
  endAt: Date;
}

export interface CalendarLayoutSlot {
  id: string;
  column: number;
  columnCount: number;
}

export const clipToDay = <T extends CalendarLayoutEvent>(event: T, dayStart: Date, dayEnd: Date): T | null => {
  const [start, end] = [event.startAt.getTime(), event.endAt.getTime()];
  const [from, to] = [dayStart.getTime(), dayEnd.getTime()];
  if (!TimeSpan.overlaps(event, { startAt: dayStart, endAt: dayEnd }, { pointInclusive: true })) return null;
  return { ...event, startAt: new Date(Math.max(start, from)), endAt: new Date(Math.max(Math.min(end, to), start)) };
};

export const calendarLayout = (events: CalendarLayoutEvent[], minDurationMs = 0): CalendarLayoutSlot[] => {
  const spans = events
    .map((event, idx) => {
      const start = event.startAt.getTime();
      return { idx, start, end: Math.max(event.endAt.getTime(), start + minDurationMs) };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end || a.idx - b.idx);
  const slots: CalendarLayoutSlot[] = events.map(({ id }) => ({ id, column: 0, columnCount: 1 }));
  let cluster: number[] = [];
  let columnEnds: number[] = [];
  let clusterEnd = Number.NEGATIVE_INFINITY;
  const close = () => {
    for (const idx of cluster) slots[idx].columnCount = columnEnds.length;
    [cluster, columnEnds] = [[], []];
  };
  for (const { idx, start, end } of spans) {
    if (start >= clusterEnd) close();
    const free = columnEnds.findIndex((columnEnd) => columnEnd <= start);
    const column = free === -1 ? columnEnds.length : free;
    columnEnds[column] = end;
    slots[idx].column = column;
    cluster.push(idx);
    clusterEnd = cluster.length === 1 ? end : Math.max(clusterEnd, end);
  }
  close();
  return slots;
};

export interface CalendarLaneEvent extends CalendarLayoutEvent {
  allDay?: boolean;
}

export interface CalendarLaneSegment {
  id: string;
  start: number;
  span: number;
  lane: number;
}

const dayMs = 86_400_000;

export const calendarLanes = (events: CalendarLaneEvent[], from: Date, dayCount: number): CalendarLaneSegment[] => {
  const origin = from.getTime();
  const indexOf = (ms: number) => Math.floor((ms - origin) / dayMs);
  const segments = events
    .map((event) => {
      const startMs = event.startAt.getTime();
      const first = Math.max(indexOf(startMs), 0);
      const last = Math.min(indexOf(Math.max(event.endAt.getTime() - 1, startMs)), dayCount - 1);
      return { id: event.id, start: first, span: last - first + 1, startMs, allDay: event.allDay ?? false };
    })
    .filter((segment) => segment.span > 0)
    .sort(
      (a, b) => a.start - b.start || b.span - a.span || Number(b.allDay) - Number(a.allDay) || a.startMs - b.startMs,
    );
  const laneEnds: number[] = [];
  return segments.map(({ id, start, span }) => {
    const free = laneEnds.findIndex((end) => end < start);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = start + span - 1;
    return { id, start, span, lane };
  });
};
