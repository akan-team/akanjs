"use client";
import { useContext, useEffect, useState } from "react";
import { sharedContext } from "../client/sharedContext";

// A portalled overlay leaves its opener's DOM subtree, so `contains` reads a click in it as outside. Context still
// reaches through the portal, so every overlay root is stamped with the scope that rendered it.
export const OVERLAY_LAYER_ATTR = "data-akan-overlay";

// A Popconfirm (and its scrim) outranks a dropdown because `Model.RemoveWrapper` opens one from a menu item, and the
// answering click must not also select in the menu. A Select's options, being a field's, stay under both. A modal
// outranks all of them on `<body>`; an overlay opened inside one portals into its root, so it lands above the panel.
// A tooltip labels whichever of those it sits on, so it tops them all and stays under a modal. An agent's approval
// card tops even a modal: the call it asks about may be one of the modal's own controls.
// The agent's launcher floats over the page but under every menu and modal it would otherwise cover.
// The open agent panel drives every overlay a page opens, so it tops them all; one opened from the panel tops it,
// unless the panel's turn waits on an answer and that overlay's scrim would cover the card. One a card opens tops both.
// A toast tops every one of them, the panel included: it reports what that overlay's own controls did, and it passes
// clicks through around its cards. Reconnect blocks the whole app on purpose, so nothing tops it.
export const overlayZ = {
  agentLauncher: 80,
  select: 90,
  dropdown: 100,
  popconfirmScrim: 105,
  popconfirm: 110,
  tooltip: 115,
  modal: 120,
  approval: 130,
  agentPanelOverlaySunk: 145,
  agentPanel: 150,
  agentPanelOverlay: 160,
  agentPanelCardOverlay: 170,
  toast: 180,
  reconnect: 200,
} as const;

const OVERLAY_SCRIM_ATTR = "data-akan-scrim";

export const holdsScrim = (layer: HTMLElement | null) => !!layer?.querySelector(`[${OVERLAY_SCRIM_ATTR}]`);

export const useHoldsScrim = (layer: HTMLElement | null) => {
  const [holds, setHolds] = useState(false);
  useEffect(() => {
    if (!layer) return;
    const read = () => setHolds(holdsScrim(layer));
    read();
    const observer = new MutationObserver(read);
    observer.observe(layer, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [layer]);
  return holds;
};

const OverlayOwnerContext = /* @__PURE__ */ sharedContext("overlayOwner", "");

/** Takes the scope from {@link useOverlayScope}. */
export const OverlayOwnerProvider = OverlayOwnerContext.Provider;

/** Nests under the enclosing scope as a `parent/child` path. */
export const useOverlayScope = (id: string) => {
  const parent = useContext(OverlayOwnerContext);
  return parent ? `${parent}/${id}` : id;
};

/** Spread onto every root an overlay portals out of its own tree. */
export const useOverlayLayerProps = (scrim = false) => ({
  [OVERLAY_LAYER_ATTR]: useContext(OverlayOwnerContext),
  ...(scrim ? { [OVERLAY_SCRIM_ATTR]: "" } : null),
});

/** True when the click landed in an overlay `scope`, or a scope nested in it, rendered; any other is outside. */
export const isOwnOverlayClick = (target: EventTarget | null, scope: string) => {
  if (!(target instanceof Element)) return false;
  const owner = target.closest(`[${OVERLAY_LAYER_ATTR}]`)?.getAttribute(OVERLAY_LAYER_ATTR);
  return !!owner && (owner === scope || owner.startsWith(`${scope}/`));
};

const OverlayPortalContext = /* @__PURE__ */ sharedContext<HTMLElement | null>("overlayPortal", null);

/** Takes the root a modal draws its panel in; overlays rendered under it portal there instead of `<body>`. */
export const OverlayPortalProvider = OverlayPortalContext.Provider;

/** The element an overlay portals into: the enclosing modal's root, else `<body>`. `null` until mounted. */
export const useOverlayPortal = () => {
  const host = useContext(OverlayPortalContext);
  // Set in an effect: the first client pass has to match the server's, which portalled nothing.
  const [body, setBody] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setBody(document.body);
  }, []);
  return host ?? body;
};
