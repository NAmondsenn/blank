// Log lines for faults that can last, such as Tidal being down: each is written once while it stays the same for its key
// (an account), so an hour's outage is one line, not one a minute. A new reason is written, and so is the same one again
// after clear(key), which a call that went through makes.

/** A fresh set of keys and the last reason written for each. */
export function logOnce() {
  const last = new Map()
  return {
    /** Writes `line` unless the last one written for `key` had this `reason` (by default the line itself). */
    note(key, line, reason = line) {
      if (last.get(key) === reason) return
      last.set(key, reason)
      console.log(line)
    },
    clear(key) {
      last.delete(key)
    },
  }
}
