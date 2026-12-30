import {Component, type ErrorInfo, type ReactNode} from 'react';
import {tr} from '../i18n/index.tsx';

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
      errorMessage:
        error.message ||
        tr('Er is een onverwachte fout opgetreden.', 'An unexpected error occurred.'),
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
            <h1 className="text-2xl font-bold tracking-tight">
              {tr('Er ging iets mis', 'Something went wrong')}
            </h1>
            <p className="text-xs text-neutral-400 break-words">
              {this.state.errorMessage ||
                tr(
                  'Vernieuw de pagina om opnieuw te proberen.',
                  'Refresh the page to try again.',
                )}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
            >
              {tr('Opnieuw laden', 'Reload')}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
