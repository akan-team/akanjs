import { layout } from "akanjs/client";

export default layout().render(({ children }) => {
  return <section id="info">{children}</section>;
});
