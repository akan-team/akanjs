interface HeldFile {
  id: string;
}

export interface FileHolder<T extends HeldFile> {
  held: readonly T[];
  hold: (files: T[]) => void;
  /** Draws the field again, which puts the page's own `value` back into `held`. */
  drawAgain: () => void;
}

const idsOf = (files: readonly HeldFile[]) => files.map(({ id }) => id).join();

/** Puts an answer into what the field holds as it lands, since a slow one finds another value than it was asked for. */
export const fieldFilesOf = <T extends HeldFile>(holder: FileHolder<T>) => {
  let picks = 0;
  let landed: { pick: number; ids: string } | null = null;
  let coming = 0;
  const write = (files: T[]) => {
    // Two answers may land before the page draws the first; a page that keeps none passes the same `value` ever after.
    holder.held = files;
    holder.hold(files);
    holder.drawAgain();
  };
  return {
    /** Counts the files on their way too, which are not held before they are answered. */
    hasRoomFor: (count: number, max: number) => holder.held.length + coming + count <= max,
    sending: async (count: number, send: () => Promise<void>) => {
      coming += count;
      try {
        await send();
      } finally {
        coming -= count;
      }
    },
    add: async (upload: Promise<T[]>) => {
      const files = await upload;
      write([...holder.held, ...files]);
    },
    /** For a field of one file: a newer pick stays, and so does another file the field was given meanwhile. */
    replace: async (upload: Promise<T[]>) => {
      picks += 1;
      const pick = picks;
      const idsAtPick = idsOf(holder.held);
      const files = (await upload).slice(0, 1);
      const ids = idsOf(holder.held);
      const holdsOlderPick = !!landed && landed.pick < pick && landed.ids === ids;
      if (ids !== idsAtPick && !holdsOlderPick) return;
      landed = { pick, ids: idsOf(files) };
      write(files);
    },
    refresh: (updatedFiles: T[]) => {
      const updatedOf = (file: T) => updatedFiles.find(({ id }) => id === file.id);
      if (holder.held.some(updatedOf)) write(holder.held.map((file) => updatedOf(file) ?? file));
    },
  };
};
