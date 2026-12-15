/**
 * The quickest of five runs of `fn`, in milliseconds: one run's time can be stretched by a busy machine, five can't all be.
 * For tests that something takes time in step with its input rather than its square.
 */
export function quickest(fn) {
  let best = Infinity
  for (let i = 0; i < 5; i++) {
    const began = process.hrtime.bigint()
    fn()
    best = Math.min(best, Number(process.hrtime.bigint() - began) / 1e6)
  }
  return best
}
