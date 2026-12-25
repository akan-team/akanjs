interface HeldFile {
  id: string;
}

export interface FileHolder<T extends HeldFile> {
  held: readonly T[];
  hold: (files: T[]) => void;
}

/** Puts an answer into what the field holds as it lands, since a slow one finds another value than it was asked for. */
export const fieldFilesOf = <T extends HeldFile>(holder: FileHolder<T>) => {
  let newestPick = 0;
  const write = (files: T[]) => {
    // Two answers may land before the page draws the first.
    holder.held = files;
    holder.hold(files);
  };
  const holds = (ids: string[]) => ids.join() === holder.held.map(({ id }) => id).join();
  return {
    add: async (upload: Promise<T[]>) => {
      const files = await upload;
      write([...holder.held, ...files]);
    },
    /** For a field of one file: the newest pick counts, and none does once the field was given another file. */
    replace: async (upload: Promise<T[]>) => {
      newestPick += 1;
      const pick = newestPick;
      const ids = holder.held.map(({ id }) => id);
      const files = await upload;
      if (pick === newestPick && holds(ids)) write(files.slice(0, 1));
    },
    refresh: (updatedFiles: T[]) => {
      const updatedOf = (file: T) => updatedFiles.find(({ id }) => id === file.id);
      if (holder.held.some(updatedOf)) write(holder.held.map((file) => updatedOf(file) ?? file));
    },
  };
};
