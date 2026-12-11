import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Info, ArrowUpRight } from 'lucide-react';
import { hasIdentity, importFromRecoveryToken } from '../lib/identity';
import { useToast } from './useToast';
import { SiteHeader } from './SiteHeader';
import { KeyArt } from './art';
import './account.css';

export function RestorePage() {
  const [nsec, setNsec] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const toast = useToast();

  const handleRestore = () => {
    if (!nsec.trim().startsWith('nsec1')) {
      setError('That’s not a recovery key. It starts with nsec1.');
      return;
    }

    setLoading(true);
    const result = importFromRecoveryToken(nsec.trim());

    if (result.success) {
      toast.showToast('Welcome back', 'success');
      setTimeout(() => navigate('/dashboard'), 500);
    } else {
      setError('That key didn’t work. Check you copied all of it.');
      setLoading(false);
    }
  };

  return (
    <div className="account-page">
      <SiteHeader compact />
      <main className="account-layout">
        <div className="account-intro">
          <h1>
            Restore
            <br />
            your account.
          </h1>
          <p className="account-description">
            Paste your recovery key to get back your stashes and earnings.
          </p>
          <KeyArt className="account-key-art" />
        </div>

        <section className="account-card" aria-label="Restore">
          <label htmlFor="recovery-token" className="account-label">
            Recovery key
          </label>
          <textarea
            id="recovery-token"
            value={nsec}
            onChange={(e) => {
              setNsec(e.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'recovery-error' : undefined}
            placeholder="nsec1…"
            rows={4}
            autoComplete="off"
            spellCheck={false}
            className="input-field font-mono text-sm resize-none"
          />
          {error && (
            <p id="recovery-error" role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}

          <div className="account-info">
            <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              {hasIdentity()
                ? 'This replaces the account in this browser. Save its key first.'
                : 'You got it when you made your first stash.'}
            </p>
          </div>

          <button
            onClick={handleRestore}
            disabled={loading || !nsec.trim()}
            className="btn-primary w-full"
          >
            {loading ? 'Restoring…' : 'Restore account'}
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </section>
      </main>
    </div>
  );
}
