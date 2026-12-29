import {Component, type ErrorInfo, type ReactNode} from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {hasError: false, errorMessage: null};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Er is een onverwachte fout opgetreden.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Uncaught app error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh w-full bg-black text-white flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-3xl border border-neutral-800 bg-neutral-950 p-7 text-center shadow-2xl space-y-4">
            <h1 className="text-2xl font-bold tracking-tight">Er ging iets mis</h1>
            <p className="text-xs text-neutral-400 break-words">
              {this.state.errorMessage || 'Vernieuw de pagina om opnieuw te proberen.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
            >
              Opnieuw laden
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
