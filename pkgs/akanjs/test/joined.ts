import type { FetchPolicy } from "akanjs/common";

type RoomPolicy = Pick<FetchPolicy, "onJoined" | "onRefused">;

/**
 * Subscribes, and resolves with what ends the subscription once the server has answered it: all that is published from
 * then on is heard. Hand the policy to the subscribe call as its last argument.
 */
export const joined = async <Leave extends () => unknown>(
  subscribe: (policy: RoomPolicy) => Leave,
  timeoutMs = 5_000,
): Promise<Leave> => {
  const answer = Promise.withResolvers<void>();
  const leave = subscribe({ onJoined: answer.resolve, onRefused: answer.reject });
  const timer = setTimeout(
    () =>
      answer.reject(
        new Error(
          `joined: the server did not accept the subscription within ${timeoutMs}ms; a guard may have refused it`,
        ),
      ),
    timeoutMs,
  );
  try {
    await answer.promise;
    return leave;
  } catch (error) {
    leave();
    throw error;
  } finally {
    clearTimeout(timer);
  }
};
