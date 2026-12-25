// A double click or a double tap: its second press comes just after the first and in the same place, but the first may have
// changed what is there. A sitting's steps have their buttons in the same place, so "Mark it" pressed twice would press
// "Score this round" too, and keep a round with nothing lit. So the second press does nothing on a page or a step that came
// up under it. On the same step both count: a point lit and dimmed, points removed one after another. So does every press
// of a key: it has no place on the screen, and focus has moved on by the next. Pure, so test/press.test.mjs runs this file
// in Node with type stripping.

/** A press: when, in milliseconds, and where on the screen, or that it was made with a key. */
export type Press = { at: number; x: number; y: number; key?: boolean }

/** The longest a double click takes, and how far apart two taps of a finger land. */
const TWICE_MS = 500
const TWICE_PX = 30

/** Says of each press in turn, with the page and step it came on, whether it is let through. */
export function pressGuard(): (press: Press, step: string) => boolean {
  let last: (Press & { step: string }) | null = null
  return (press, step) => {
    if (press.key) return true
    const stray = last != null && last.step !== step && press.at - last.at < TWICE_MS && Math.hypot(press.x - last.x, press.y - last.y) < TWICE_PX
    if (!stray) last = { ...press, step }
    return !stray
  }
}
