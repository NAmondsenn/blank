// The on-screen keyboard of a phone or a tablet. Asked to (index.html, interactive-widget=resizes-content), a browser makes
// the page itself shorter while it is up, so whatever is laid out to the page's height sits above it. An older iPhone lays
// it over the page instead and moves the page about underneath: there the part still on screen is given as well, for the
// page to fit in. Pure, so test/keyboard.test.mjs runs this file in Node with type stripping; lib/hooks.ts reads the
// window for it.

/** The window as it is now: the page's size, the part of it on screen (the visual viewport, its height as zoomed by
 * `scale`), the device's screen by its long and short side, whether it is worked with a finger, and whether a text field
 * has the focus. */
export type View = {
  width: number; height: number
  seen: number; top: number; scale: number
  screen: { long: number; short: number; landscape: boolean }
  touch: boolean; typing: boolean
}
/** Whether the keyboard is up, and the part of the page on screen when the keyboard lies over the page. */
export type Keyboard = { up: boolean; room: { top: number; height: number } | null }

/** Shorter by more than this is the keyboard: a browser's own bars come and go by less. */
const KEYBOARD_PX = 150
/** The least of the screen's height a browser leaves the page with the keyboard away: what it is measured against when the
 * phone is turned round with the keyboard up. */
const WITHOUT = 0.8
/** What rounding may leave between the page's height and the part on screen. */
const ROUNDING_PX = 8

/** Says of the window, each time it changes, whether the keyboard is up. */
export function keyboardWatch(): (view: View) => Keyboard {
  let width = 0
  let tallest = 0
  return ({ width: w, height, seen, top, scale, screen, touch, typing }) => {
    const shown = seen * scale
    if (w !== width) {
      width = w
      tallest = WITHOUT * (screen.landscape ? screen.short : screen.long)
    }
    tallest = Math.max(tallest, shown)
    const up = touch && typing && tallest - shown > KEYBOARD_PX
    // Made larger with two fingers, the part on screen is what the user chose to look at, not the room there is.
    const over = up && Math.abs(scale - 1) < 0.01 && height - shown > ROUNDING_PX
    return { up, room: over ? { top, height: seen } : null }
  }
}
