export class BackupId {
  static readonly #pattern = /^backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/;

  static at(now: Date) {
    return `backup-${now.toISOString().replace(/[:.]/g, "-")}`;
  }

  /** `null` for a name no backup gave itself. */
  static timeOf(id: string): Date | null {
    const [, day, hour, minute, second, ms] = BackupId.#pattern.exec(id) ?? [];
    return day ? new Date(`${day}T${hour}:${minute}:${second}.${ms}Z`) : null;
  }

  static sorted(ids: Iterable<string>) {
    return [...ids].filter((id) => BackupId.timeOf(id)).sort();
  }
}
