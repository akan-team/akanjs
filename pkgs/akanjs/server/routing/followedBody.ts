/**
 * `body`, and one call of `ended` once nothing of it is left to send: read to its end, given up by the caller, or
 * failed, which is the only time `failure` is set. Who passes `ended` logs that failure.
 */
export const followedBody = (
  body: ReadableStream<Uint8Array>,
  ended: (failure?: { error: unknown }) => void,
): ReadableStream<Uint8Array> => {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        try {
          const { done, value } = await reader.read();
          if (!done) return controller.enqueue(value);
        } catch (error) {
          ended({ error });
          //? Either way the caller's connection is cut; given the error, Bun also prints it whole, past the logger.
          return controller.error(undefined);
        }
        ended();
        controller.close();
      },
      cancel: async (reason) => {
        ended();
        await reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
};
