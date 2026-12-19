import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'

const ticket = window.location.hash.match(/^#track\/([a-f0-9-]{36})$/i)?.[1]
window.addEventListener('hashchange', () => {
  if (ticket || location.hash.startsWith('#track/')) location.reload()
})
// Each lazy entry needs its own CSS dependencies on a direct navigation.
const App = ticket
  ? React.lazy(() => import('./components/ProductionTrack'))
  : React.lazy(() => import('./App.jsx'))

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <React.Suspense fallback={<p className="p-6">Memuat…</p>}>
      <App ticket={ticket} />
    </React.Suspense>
  </React.StrictMode>,
)
