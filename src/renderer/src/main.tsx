import React from 'react'
import ReactDOM from 'react-dom/client'
import { getCurrentWindow } from '@tauri-apps/api/window'
import App from './App'
import SettingsApp from './SettingsApp'
import { api, installFileDrops } from './api'
import './styles.css'

window.api = api

const isSettingsWindow = getCurrentWindow().label === 'settings'
if (isSettingsWindow) document.body.classList.add('settings-window')
else installFileDrops()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isSettingsWindow ? <SettingsApp /> : <App />}</React.StrictMode>
)
