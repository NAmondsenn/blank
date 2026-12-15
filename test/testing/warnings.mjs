// node:sqlite prints an ExperimentalWarning when it loads. Import this before loading it: that warning is dropped and
// every other warning still prints, as Node would print it.
const shown = process.listeners('warning')
process.removeAllListeners('warning')
process.on('warning', w => {
  if (w.name !== 'ExperimentalWarning') for (const listener of shown) listener(w)
})
