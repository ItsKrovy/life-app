import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './daybook.css'
import './workspaces.css'
import { Daybook } from './daybook'

const root = document.getElementById('root')
if (root) createRoot(root).render(<StrictMode><Daybook /></StrictMode>)
