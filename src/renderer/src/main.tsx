import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import SettingsApp from './SettingsApp'
import './styles.css'

const isSettingsWindow = window.location.hash === '#settings'
if (isSettingsWindow) document.body.classList.add('settings-window')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isSettingsWindow ? <SettingsApp /> : <App />}</React.StrictMode>
)
