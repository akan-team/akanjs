const told = new Set<string>();

/** Says once that a date did not come along: a spread copies its slot and not the accessor that names it. */
export const tellLostDate = (model: object, key: string) => {
  const cls = model.constructor.name;
  const name = `${cls}.${key}`;
  if (told.has(name)) return;
  told.add(name);
  console.warn(
    `${name} got no value: what it was given is a spread copy of a record, and { ...record } leaves every date out. Copy the record with new ${cls}().set(record), then set what differs: .set({ … }).`,
  );
};
