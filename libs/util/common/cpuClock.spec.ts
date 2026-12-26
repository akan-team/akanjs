//* Milliseconds of work done since it was started.
//? A clock on the wall also counts the time other programs hold the processor, so on a busy machine quick work looks slow.
export const cpuClock = () => {
  const startedAt = process.cpuUsage();
  return () => {
    const { user, system } = process.cpuUsage(startedAt);
    return Math.round((user + system) / 1_000);
  };
};
