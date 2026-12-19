export const MAX_RIPPLES = 24;
export const RIPPLE_LIFETIME_MS = 2200;
export const MIN_POINTER_INTERVAL_MS = 60;
export const MIN_POINTER_DISTANCE = 24;
export const MIN_RIPPLE_STRENGTH = 0.12;
export const MAX_RIPPLE_STRENGTH = 0.65;

export function addRipple(ripples, ripple, capacity = MAX_RIPPLES) {
  const limit = Math.max(1, Math.floor(capacity));
  return [...ripples, ripple].slice(-limit);
}

export function pruneExpired(ripples, now, lifetime = RIPPLE_LIFETIME_MS) {
  return ripples.filter((ripple) => now - ripple.startTime <= lifetime);
}

export function shouldSpawnPointerRipple(previous, next) {
  if (!previous) return true;
  const elapsed = next.time - previous.time;
  if (elapsed < MIN_POINTER_INTERVAL_MS) return false;

  return Math.hypot(next.x - previous.x, next.y - previous.y) >= MIN_POINTER_DISTANCE;
}

export function speedToStrength(speed) {
  const safeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const scaledStrength = MIN_RIPPLE_STRENGTH + safeSpeed * 0.25;
  return Math.min(MAX_RIPPLE_STRENGTH, Math.max(MIN_RIPPLE_STRENGTH, scaledStrength));
}
