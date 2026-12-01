import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// In local dev server, clear any stale Service Worker so Vite HMR never serves blank pages
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  } else {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => void r.unregister()))
      .catch(() => {});
  }
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-[#F5F6F8] flex items-center justify-center p-6">
          <div className="bg-white rounded-2xl border-2 border-[#C00A14] max-w-md w-full p-6 shadow-xl space-y-3 text-center">
            <h2 className="text-base font-extrabold text-[#0D0F12]">
              Se detectó una recarga incompleta
            </h2>
            <p className="text-xs text-neutral-600">
              {this.state.error.message || 'Ocurrió un error inesperado al renderizar la vista.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold cursor-pointer"
            >
              Recargar Enrutador Codizulca
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
