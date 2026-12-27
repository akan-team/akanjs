interface ParkedRedirect<Node> {
  node: Node;
  location: string;
  replace: boolean;
}

//? A redirect the page on screen raises while another navigation loads waits for it: that one may replace the page,
//? and owns the history entry the redirect would replace. One that ends keeping the page lets the redirect run, again
//? where it had cut the redirect's own move.
export class RscParkedRedirect<Node> {
  #parked: ParkedRedirect<Node> | null = null;
  #navId: number | null = null;

  park(redirect: ParkedRedirect<Node>): void {
    this.#parked = redirect;
    this.#navId = null;
  }

  clear(): void {
    this.#parked = null;
  }

  /** Lets go of the redirect the move `navId` made: its target has no page, or needs a document of its own. */
  ended(navId: number): void {
    if (navId === this.#navId) this.clear();
  }

  /** `follow` answers with the number of the move it makes, or `null` for none that another could cut. */
  resume(stillShown: (node: Node) => boolean, follow: (location: string, replace: boolean) => number | null): void {
    const parked = this.#parked;
    if (!parked || !stillShown(parked.node)) return;
    this.#navId = follow(parked.location, parked.replace);
    //? A pushed one is given up by Back, which would otherwise make it again for as long as its page loads.
    if (this.#navId === null || !parked.replace) this.clear();
  }
}
