const unknownZones = new Set<string>();

export const warnUnknownZone = (timeZone: string) => {
  if (process.env.NODE_ENV === "production" || unknownZones.has(timeZone)) return;
  unknownZones.add(timeZone);
  console.warn(
    `A time is shown by the visitor's own clock: this ${typeof window === "undefined" ? "server" : "browser"} knows no time zone "${timeZone}". Name it as IANA does, such as Asia/Seoul.`,
  );
};
