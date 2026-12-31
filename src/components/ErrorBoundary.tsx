import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Ocorreu um erro inesperado.' };
  }

  componentDidCatch(error: Error) {
    console.error('UI ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0C0F] text-[#F1F2F4] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#14161B] border border-white/10 p-6">
            <h2 className="font-display text-2xl font-semibold text-amber-400">Algo saiu do ritmo</h2>
            <p className="mt-2 text-sm text-neutral-300 leading-relaxed">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2 bg-amber-500 text-neutral-950 font-semibold text-sm hover:bg-amber-400 transition-colors cursor-pointer"
            >
              Recarregar aplicação
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
