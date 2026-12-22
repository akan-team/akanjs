import type { LiveRoomReads, LiveSubscribePolicy } from "./liveReads";

interface RoomHandlers {
  handleResync?: () => void;
  handleRefused?: (error: unknown) => void;
  reads?: LiveRoomReads;
}

//? `detach` first in each: a query still running was sent before what the room reports, so a refetch must not join it.
export const roomHandlersOf = (policy: LiveSubscribePolicy | undefined, detach: () => void): RoomHandlers => {
  const { onResync, onRefused, reads } = policy ?? {};
  return {
    handleResync:
      onResync &&
      (() => {
        detach();
        onResync();
      }),
    handleRefused: onRefused,
    reads: reads && {
      cursors: () => reads.cursors(),
      subscribed: (current) => {
        detach();
        reads.subscribed(current);
      },
    },
  };
};
