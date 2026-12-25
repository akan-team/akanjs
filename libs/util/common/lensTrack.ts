export interface LensSlot {
  left: number;
  top: number;
  width: number;
  height: number;
}

export class LensTrack {
  static readonly glideMs = 260;
  static readonly dragMs = 160;
  static readonly dragAfterPx = 6;
  static readonly landShare = 0.75;

  static idxAt(slots: LensSlot[], x: number, y: number) {
    let nearestIdx = -1;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (let idx = 0; idx < slots.length; idx++) {
      const slot = slots[idx];
      const dx = Math.max(slot.left - x, 0, x - slot.left - slot.width);
      const dy = Math.max(slot.top - y, 0, y - slot.top - slot.height);
      const dist = dx * dx + dy * dy;
      if (dist < nearestDist) {
        nearestIdx = idx;
        nearestDist = dist;
      }
    }
    return nearestIdx;
  }

  static isDrag(startX: number, startY: number, x: number, y: number) {
    return Math.hypot(x - startX, y - startY) > LensTrack.dragAfterPx;
  }

  static landInMs(glideStartAt: number, glideMs: number, now: number) {
    return Math.max(0, glideStartAt + glideMs * LensTrack.landShare - now);
  }
}
