import { useState } from 'react';
import { Copy, Check, AlertTriangle, Eye, EyeOff, ArrowUpRight } from 'lucide-react';
import { getRecoveryToken, acknowledgeRecovery } from '../lib/identity';
import { useToast } from './useToast';
import { copyToClipboard } from '../lib/clipboard';
import { SiteHeader } from './SiteHeader';
import { KeyArt } from './art';
import './account.css';

interface RecoveryTokenModalProps {
  onComplete: () => void;
}

export function RecoveryTokenModal({ onComplete }: RecoveryTokenModalProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const toast = useToast();
  const recoveryToken = getRecoveryToken();

  const handleCopy = async () => {
    const success = await copyToClipboard(recoveryToken);
    if (success) {
      setCopied(true);
      toast.showToast('Recovery key copied', 'success');
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.showToast('Failed to copy', 'error');
    }
  };

  const handleContinue = () => {
    if (acknowledged) {
      acknowledgeRecovery();
      onComplete();
    }
  };

  return (
    <div className="account-page">
      <SiteHeader compact bare />
      <main className="account-layout">
        <div className="account-intro">
          <h1>
            First, save
            <br />
            your recovery key.
          </h1>
          <p className="account-description">
            It’s your login. There is no email or password. Keep it in a password manager.
          </p>
          <KeyArt className="account-key-art" />
        </div>

        <section className="account-card" aria-labelledby="recovery-title">
          <h2 id="recovery-title">Your recovery key</h2>

          <div className="account-token">
            <div className="font-mono text-sm text-ink break-all select-all leading-relaxed">
              {revealed
                ? recoveryToken
                : '••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
            </div>
            <button
              type="button"
              onClick={() => setRevealed(!revealed)}
              aria-pressed={revealed}
              className="account-reveal"
            >
              {revealed ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              {revealed ? 'Hide' : 'Show'}
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className={`account-copy ${copied ? 'is-copied' : ''}`}
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied' : 'Copy recovery key'}
          </button>

          <div className="account-warning">
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <p>
              <strong>Never share it.</strong> Lose it and nobody can get your earnings back.
            </p>
          </div>

          <label className="account-acknowledge">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            <span>I saved my recovery key.</span>
          </label>

          <button
            type="button"
            onClick={handleContinue}
            disabled={!acknowledged}
            className="btn-primary w-full"
          >
            Continue
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </section>
      </main>
    </div>
  );
}
