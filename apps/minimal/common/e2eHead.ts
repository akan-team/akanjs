const draws = new Map<string, number>();

/** What the devOnly `/e2e/head` pages write into a head, and how often the server drew a part of them. */
export const e2eHead = {
  ran: (name: string) => `(globalThis.__e2eRan??=[]).push(${JSON.stringify(name)})`,
  fileOf: (script: string) => `data:text/javascript,${encodeURIComponent(script)}`,
  named: (name: string) => JSON.stringify({ "@context": "https://schema.org", "@type": "Thing", name }),
  drawn: (part: string) => {
    const times = (draws.get(part) ?? 0) + 1;
    draws.set(part, times);
    return times;
  },
};
