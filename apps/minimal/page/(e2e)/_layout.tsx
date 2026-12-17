import { layout } from "akanjs/client";

export default layout()
  .config({ devOnly: true })
  .search("board", String)
  .render(({ board, children }) => (
    <>
      <output data-e2e="board">{board ?? "none"}</output>
      {children}
    </>
  ));
