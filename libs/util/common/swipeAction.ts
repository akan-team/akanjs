export type SwipeFace = "start" | "end";
export type SwipeRelease = "fire" | "hold" | "close";
export type SwipeAxis = "x" | "y";

export class SwipeAction {
  //? akanjs hands a drag starting this close to the left edge to the page's swipe back.
  static readonly edgePx = 24;
  static readonly slopPx = 8;
  static readonly flickPxPerMs = 0.5;
  static readonly flickMinPx = 40;
  static readonly holdPx = 96;

  //? 1.25 keeps a swipe within atan(1 / 1.25) ≈ 39° of horizontal, so a thumb's arcing scroll stays a scroll.
  static axisOf(dx: number, dy: number): SwipeAxis | null {
    if (Math.abs(dx) < SwipeAction.slopPx && Math.abs(dy) < SwipeAction.slopPx) return null;
    return Math.abs(dx) > Math.abs(dy) * 1.25 ? "x" : "y";
  }
  static armAt(width: number) {
    return Math.min(108, Math.max(72, width * 0.25));
  }
  static fireAt(width: number) {
    return SwipeAction.holdPx + Math.min(72, Math.max(48, width * 0.15));
  }
  static faceOf(offset: number): SwipeFace | null {
    return offset > 0 ? "start" : offset < 0 ? "end" : null;
  }
  //? iOS's rubber band: the further past the edge, the less each pixel moves.
  static #band(over: number, span: number) {
    return (1 - 1 / ((over * 0.55) / span + 1)) * span;
  }
  static offsetOf(dx: number, width: number, canGo: boolean, isHeld = false) {
    const sign = dx < 0 ? -1 : 1;
    const abs = Math.abs(dx);
    if (!canGo) return sign * SwipeAction.#band(abs, 24);
    const reach = (isHeld ? SwipeAction.fireAt(width) : SwipeAction.armAt(width)) + 48;
    return sign * (abs <= reach ? abs : reach + SwipeAction.#band(abs - reach, 64));
  }
  static isArmed(offset: number, width: number) {
    return Math.abs(offset) >= SwipeAction.armAt(width);
  }
  static isFiring(offset: number, width: number) {
    return Math.abs(offset) >= SwipeAction.fireAt(width);
  }
  static #isFlick(travel: number, velocity: number) {
    const isSameWay = Math.sign(velocity) === Math.sign(travel);
    return isSameWay && Math.abs(velocity) >= SwipeAction.flickPxPerMs && Math.abs(travel) >= SwipeAction.flickMinPx;
  }
  static releaseOf(offset: number, from: number, velocity: number, width: number): SwipeRelease {
    const face = SwipeAction.faceOf(offset);
    const held = SwipeAction.faceOf(from);
    const travel = offset - from;
    if (!held)
      return face && (SwipeAction.isArmed(offset, width) || SwipeAction.#isFlick(travel, velocity)) ? "hold" : "close";
    if (face !== held) return "close";
    const isOnward = Math.sign(travel) === Math.sign(from);
    if (SwipeAction.#isFlick(travel, velocity)) return isOnward ? "fire" : "close";
    if (SwipeAction.isFiring(offset, width)) return "fire";
    return Math.abs(offset) >= SwipeAction.holdPx / 2 ? "hold" : "close";
  }
}
