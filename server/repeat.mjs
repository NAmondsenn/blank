// The server's sweeps (deleted and sample accounts, sittings left open) run on this: once after a wait, then on a
// steady beat, never two of one sweep at once, and never holding the process open.

/**
 * Runs `sweep` after `firstMs`, then every `everyMs`, one at a time. The timers never keep the process alive. `what` names
 * the sweep in the log line when one fails. Returns a stop function.
 */
export function repeat(sweep, firstMs, everyMs, what = 'A sweep of accounts') {
  let running = false
  let stopped = false
  const run = async () => {
    if (running || stopped) return
    running = true
    try {
      await sweep()
    } catch (err) {
      console.error(`${what} failed (${err?.message ?? err}).`)
    } finally {
      running = false
    }
  }
  let every = null
  const first = setTimeout(() => {
    run()
    every = setInterval(run, everyMs)
    every.unref()
  }, firstMs)
  first.unref()
  return () => {
    stopped = true
    clearTimeout(first)
    clearInterval(every)
  }
}
