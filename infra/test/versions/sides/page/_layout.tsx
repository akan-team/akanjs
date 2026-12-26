import "./styles.css";
import { Parcel } from "@apps/sides/client";
import { rootLayout } from "akanjs/client";
import { Link } from "akanjs/ui";

export default rootLayout()
  .theme("light")
  .head(<title>sides</title>)
  .render(({ children }) => {
    return (
      <>
        <nav id="nav" data-side={process.env.SIDE}>
          <Link id="to-home" href="/">
            home
          </Link>
          <Link id="to-about" href="/about">
            about
          </Link>
          <Link id="to-terms" href="/terms">
            terms
          </Link>
        </nav>
        <Parcel.Zone.Hands />
        {children}
      </>
    );
  });
