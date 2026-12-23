// Runs one of the page's hooks (src/**/*.ts) in Node: just enough of React for a hook on its own, with no page drawn, and a
// small stand-in for the browser round it. Importing this file must come before the hook's own file, which must then be
// loaded with `await import(...)`: 'react' and the page's imports without an ending are resolved here.
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react') return { url: import.meta.url, shortCircuit: true }
    if (specifier.startsWith('.') && !/\.\w+$/.test(specifier)) {
      const url = new URL(`${specifier}.ts`, context.parentURL)
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true }
    }
    return next(specifier, context)
  },
})

// ---------- React's hooks, for one hook at a time ----------

let current = null

/** Runs `hook` as a component would: `now` is what it returned last, `unmount()` lets it go, once. State set together is
 * applied together, a microtask later. */
export function mount(hook) {
  const self = { slots: [], at: 0, waiting: false, again: false, effects: [], gone: false }
  let now
  const render = () => {
    self.waiting = false
    if (self.gone) return
    do {
      Object.assign(self, { at: 0, again: false, effects: [] })
      current = self
      now = hook()
      current = null
    } while (self.again)
    for (const run of self.effects) run()
  }
  self.schedule = () => {
    if (self.waiting || self.gone) return
    self.waiting = true
    queueMicrotask(render)
  }
  render()
  return {
    get now() { return now },
    unmount() {
      if (self.gone) return
      self.gone = true
      for (const slot of self.slots) slot.cleanup?.()
    },
  }
}

const slot = make => (current.slots[current.at++] ??= make())
const same = (a, b) => Boolean(a && b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))

export function useState(initial) {
  const self = current
  const s = slot(() => {
    const made = { value: typeof initial === 'function' ? initial() : initial }
    made.set = next => {
      const value = typeof next === 'function' ? next(made.value) : next
      if (Object.is(value, made.value)) return
      made.value = value
      if (current === self) self.again = true
      else self.schedule()
    }
    return made
  })
  return [s.value, s.set]
}
export function useReducer(reduce, initial) {
  const [value, set] = useState(initial)
  return [value, action => set(v => reduce(v, action))]
}
export const useRef = initial => slot(() => ({ current: initial }))
export function useMemo(make, deps) {
  const s = slot(() => ({}))
  if (!same(s.deps, deps)) Object.assign(s, { value: make(), deps })
  return s.value
}
export const useCallback = (f, deps) => useMemo(() => f, deps)
export function useEffect(effect, deps) {
  const s = slot(() => ({}))
  if (deps && same(s.deps, deps)) return
  s.deps = deps
  current.effects.push(() => {
    s.cleanup?.()
    s.cleanup = effect() || undefined
  })
}
export const useLayoutEffect = useEffect
export const createElement = () => null

// ---------- the browser ----------

const kept = new Map()
const methods = {
  getItem: key => kept.get(key) ?? null,
  setItem: (key, value) => { kept.set(key, String(value)) },
  removeItem: key => { kept.delete(key) },
  clear: () => kept.clear(),
}
const listening = () => {
  const heard = new Set()
  return {
    addEventListener: (type, f) => heard.add([type, f]),
    removeEventListener: (type, f) => { for (const h of heard) if (h[0] === type && h[1] === f) heard.delete(h) },
    dispatchEvent: event => { for (const [type, f] of [...heard]) if (type === event.type) f(event) },
  }
}
globalThis.localStorage = new Proxy({}, {
  get: (_, key) => methods[key],
  ownKeys: () => [...kept.keys()],
  getOwnPropertyDescriptor: (_, key) => (kept.has(key) ? { enumerable: true, configurable: true, value: kept.get(key) } : undefined),
})
globalThis.window = Object.assign(listening(), { scrollTo() {}, setTimeout, clearTimeout })
globalThis.document = Object.assign(listening(), { visibilityState: 'visible' })
globalThis.location = { pathname: '/sit/1', search: '' }
globalThis.history = {
  state: null,
  pushState(state, _, to) { Object.assign(history, { state }); location.pathname = to },
  replaceState(state, _, to) { Object.assign(history, { state }); if (to) location.pathname = to },
}
