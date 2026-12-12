import type { ReactNode } from 'react';
import { SiteHeader } from './SiteHeader';
import { Mascot } from './art';
import './pages.css';

interface StatePageProps {
  art?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}

/** Full-page message: not found, error, success, expired. */
export function StatePage({ art, title, children, actions }: StatePageProps) {
  return (
    <div className="scenic-page">
      <SiteHeader compact />
      <main className="state-page">
        <div className="state-box">
          {art && <div className="state-art">{art}</div>}
          <h1>{title}</h1>
          {children}
          {actions && <div className="state-actions">{actions}</div>}
        </div>
      </main>
    </div>
  );
}

export function LoadingPage({ label }: { label: string }) {
  return (
    <div className="scenic-page">
      <SiteHeader compact />
      <main className="state-page">
        <p className="state-loading" role="status">
          <Mascot />
          {label}
        </p>
      </main>
    </div>
  );
}
