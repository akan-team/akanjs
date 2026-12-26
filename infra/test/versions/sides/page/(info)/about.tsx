import { page } from "akanjs/client";

export default page()
  .head(<title>about of sides</title>)
  .render(() => {
    return <main id="about">about</main>;
  });
