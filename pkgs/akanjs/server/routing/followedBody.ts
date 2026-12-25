/**
 * `body`, and one call of `ended` once nothing of it is left to send: read to its end, given up by the caller, or
 * failed, which is the only time `failure` is set. Who passes `ended` logs that failure. `refusal` is asked before each
 * part, with the bytes sent so far: it takes the time the part has to wait, or says why the body is cut there.
 */
export const followedBody = (
  body: ReadableStream<Uint8Array>,
  ended: (failure?: { error: unknown }) => void,
  refusal?: (sentBytes: number) => Promise<string | null>,
): ReadableStream<Uint8Array> => {
  const reader = body.getReader();
  let sentBytes = 0;
  let isOver = false;
  const end = (failure?: { error: unknown }) => {
    if (isOver) return;
    isOver = true;
    ended(failure);
  };
  const cut = (controller: ReadableStreamDefaultController<Uint8Array>, error: unknown) => {
    end({ error });
    //? Either way the caller's connection is cut; given the error, Bun also prints it whole, past the logger.
    controller.error(undefined);
  };
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        const refused = (await refusal?.(sentBytes)) ?? null;
        if (isOver) return;
        if (refused !== null) {
          cut(controller, refused);
          return await reader.cancel().catch(() => undefined);
        }
        try {
          const { done, value } = await reader.read();
          if (!done) {
            sentBytes += value.byteLength;
            return controller.enqueue(value);
          }
        } catch (error) {
          return cut(controller, error);
        }
        end();
        controller.close();
      },
      cancel: async (reason) => {
        end();
        await reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
};
