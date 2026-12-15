/**
 * What was seen within the last `ms`. Entries can hold passwords: each one is dropped when its
 * time ends, not when the next one happens to come.
 */
export function recent(ms) {
  const timers = new Map();
  return {
    /** False when `key` is already there. */
    add(key) {
      if (timers.has(key)) return false;
      timers.set(key, setTimeout(() => timers.delete(key), ms));
      return true;
    },
    clear() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
    get size() {
      return timers.size;
    },
  };
}
