export const PULL_TO_REFRESH_AXIS_LOCK_PX = 8;
export const PULL_TO_REFRESH_THRESHOLD_PX = 70;
export const PULL_TO_REFRESH_MAX_OFFSET_PX = 96;
export const PULL_TO_REFRESH_SETTLED_OFFSET_PX = 56;

export type PullToRefreshAxis = "horizontal" | "vertical" | null;

export function pullToRefreshAxis(
  lengthX: number,
  lengthY: number,
): PullToRefreshAxis {
  const horizontal = Math.abs(lengthX);
  const vertical = Math.abs(lengthY);
  if (Math.max(horizontal, vertical) < PULL_TO_REFRESH_AXIS_LOCK_PX) {
    return null;
  }
  return horizontal > vertical ? "horizontal" : "vertical";
}

export function pullToRefreshDistance(lengthY: number): number {
  if (lengthY >= 0) return 0;
  return Math.min(Math.abs(lengthY), PULL_TO_REFRESH_MAX_OFFSET_PX);
}

export function pullToRefreshReady(
  distance: number,
  threshold = PULL_TO_REFRESH_THRESHOLD_PX,
): boolean {
  return distance >= threshold;
}
