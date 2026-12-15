import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import './styles.css'
import './styles/tokens.css'
import { App } from './App'

createRoot(document.getElementById('app')!).render(<StrictMode><App /></StrictMode>)
