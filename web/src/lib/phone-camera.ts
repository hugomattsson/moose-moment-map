// Client-safe helpers for "phone as a trail camera": cheap motion detection on a tiny
// grayscale frame, so the AI check only runs when something actually moves.
export const MOTION_WIDTH = 64, MOTION_HEIGHT = 48;
export const MOTION_PIXEL_DELTA = 28;      // brightness change (0–255) that counts as a changed pixel
export const MOTION_MIN_FRACTION = .015;   // share of changed pixels that counts as motion
export const MIN_SECONDS_BETWEEN_CHECKS = 6;
export const COOLDOWN_AFTER_DETECTION_SECONDS = 60;

export function toGray(rgba: Uint8ClampedArray): Uint8Array {
  const gray = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) gray[j] = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8;
  return gray;
}
/** Share of pixels whose brightness changed by more than the threshold (0–1). */
export function motionFraction(previous: Uint8Array | null, next: Uint8Array, threshold = MOTION_PIXEL_DELTA): number {
  if (!previous || previous.length !== next.length || next.length === 0) return 0;
  let changed = 0;
  for (let i = 0; i < next.length; i++) if (Math.abs(next[i]! - previous[i]!) > threshold) changed++;
  return changed / next.length;
}
export function shouldCheck(input: { motion: number; now: number; lastCheck: number; cooldownUntil: number; busy: boolean }): boolean {
  return !input.busy && input.motion >= MOTION_MIN_FRACTION && input.now >= input.cooldownUntil && input.now - input.lastCheck >= MIN_SECONDS_BETWEEN_CHECKS * 1000;
}
