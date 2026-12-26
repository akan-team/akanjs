export interface TimeSpanLike {
  startAt: Date;
  endAt: Date;
}

export interface TimeSpanOverlapOption {
  pointInclusive?: boolean;
}

export class TimeSpan {
  static overlaps(a: TimeSpanLike, b: TimeSpanLike, { pointInclusive = false }: TimeSpanOverlapOption = {}) {
    const [start, end, from, to] = [a.startAt.getTime(), a.endAt.getTime(), b.startAt.getTime(), b.endAt.getTime()];
    return end > start || !pointInclusive ? start < to && end > from : start >= from && start < to;
  }
}
