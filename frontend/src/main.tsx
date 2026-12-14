import React from 'react'
import ReactDOM from 'react-dom/client'
import * as Sentry from '@sentry/react'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { GoogleOAuthProvider } from '@react-oauth/google'
import App from './App'
import '@livekit/components-styles'
import './index.css'

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN || ''
if (SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.2,
  })
}

export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
export const HAS_GOOGLE_CLIENT_ID = Boolean(GOOGLE_CLIENT_ID)
const GOOGLE_PROVIDER_CLIENT_ID = GOOGLE_CLIENT_ID || 'unconfigured.apps.googleusercontent.com'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 15,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: 1,
    },
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary
      fallback={
        <div className="min-h-screen bg-[#070b14] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0b1220] border border-white/10 rounded-xl p-6 text-center space-y-3">
            <h1 className="text-base font-semibold text-white">Unexpected Application Error</h1>
            <p className="text-xs text-slate-400">
              This error has been automatically reported to QUADE CONNECT Engineering via Sentry.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      }
    >
      <GoogleOAuthProvider clientId={GOOGLE_PROVIDER_CLIENT_ID}>
        <BrowserRouter>
          <QueryClientProvider client={queryClient}>
            <App />
          </QueryClientProvider>
        </BrowserRouter>
      </GoogleOAuthProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>
)
