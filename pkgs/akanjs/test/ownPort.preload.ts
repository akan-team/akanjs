//? macOS gives a server of every address a port that another program holds on 127.0.0.1 alone, and that program then
//? answers what a test asks of 127.0.0.1.
if (process.platform === "darwin") {
  const serve = Bun.serve;
  const freePort = () => {
    const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => undefined } });
    listener.stop(true);
    return listener.port;
  };
  const isOpen = ({ port, hostname, unix }: { port?: unknown; hostname?: unknown; unix?: unknown }) =>
    Number(port ?? Number.NaN) === 0 && hostname === undefined && unix === undefined;
  Bun.serve = ((options: Parameters<typeof serve>[0]) =>
    serve(isOpen(options) ? Object.assign({}, options, { port: freePort() }) : options)) as typeof serve;
}
