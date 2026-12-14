/// <reference types="vite/client" />

import type { PocketPlanetApi } from './api'

export {}

declare global {
  interface Window {
    api: PocketPlanetApi
  }
}
