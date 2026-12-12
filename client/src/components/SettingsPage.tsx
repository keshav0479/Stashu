import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  AlertTriangle,
  Trash2,
  Shield,
  Zap,
  Loader2,
  Save,
  Lightbulb,
  Server,
  Store,
} from 'lucide-react';
import { hasIdentity, getOrCreateIdentity, getPublicKeyHex, clearIdentity } from '../lib/identity';
import { getSettings, saveSettings } from '../lib/api';
import {
  getBlossomServer,
  setBlossomServer,
  validateBlossomUrl,
  PRESET_BLOSSOM_SERVERS,
  getMirroringEnabled,
  setMirroringEnabled,
} from '../lib/blossom';
import { useToast } from './useToast';
import { copyToClipboard } from '../lib/clipboard';
import { SiteHeader } from './SiteHeader';
import { RecoveryKey } from './RecoveryKey';
import { StatePage } from './StatePage';
import { EmptyFolderArt } from './art';
import './pages.css';

type SettingsTab = 'payments' | 'account' | 'advanced';

export function SettingsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<SettingsTab>('payments');
  const [nsecRevealed, setNsecRevealed] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  // Auto-settlement state
  const [lnAddress, setLnAddress] = useState('');
  const [threshold, setThreshold] = useState(0);
  const [savedLnAddress, setSavedLnAddress] = useState('');
  const [savedThreshold, setSavedThreshold] = useState(0);
  const [storefrontEnabled, setStorefrontEnabled] = useState(false);
  const [savingStorefront, setSavingStorefront] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(() => hasIdentity());
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const [settingsChanged, setSettingsChanged] = useState(false);

  // Blossom server state
  const [blossomServer, setBlossomServerState] = useState(getBlossomServer());
  // Kept in sync after mount by the preset/submit handlers below — no effect needed.
  const [customBlossomUrl, setCustomBlossomUrl] = useState(() =>
    PRESET_BLOSSOM_SERVERS.some((s) => s.url === blossomServer) ? '' : blossomServer
  );
  const [blossomUrlError, setBlossomUrlError] = useState('');
  const [mirroringEnabled, setMirroringEnabledState] = useState(getMirroringEnabled());

  useEffect(() => {
    if (hasIdentity()) {
      const pubkey = getPublicKeyHex();
      getSettings(pubkey)
        .then((s) => {
          setLnAddress(s.lnAddress);
          setThreshold(s.autoWithdrawThreshold);
          setStorefrontEnabled(s.storefrontEnabled);
          setSavedLnAddress(s.lnAddress);
          setSavedThreshold(s.autoWithdrawThreshold);
        })
        .catch(() => setSettingsLoadFailed(true))
        .finally(() => setLoadingSettings(false));
    }
  }, []);

  useEffect(() => {
    if (!showClearConfirm) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowClearConfirm(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showClearConfirm]);

  if (!hasIdentity()) {
    return (
      <StatePage
        art={<EmptyFolderArt />}
        title="No account in this browser."
        actions={
          <>
            <Link to="/sell" className="btn-primary">
              Create a stash
            </Link>
            <Link to="/restore" className="text-link">
              I have a recovery key
            </Link>
          </>
        }
      >
        <p>Create a stash or restore your account first.</p>
      </StatePage>
    );
  }

  const identity = getOrCreateIdentity();

  const handleCopy = async (value: string, field: string) => {
    const success = await copyToClipboard(value);
    if (success) {
      setCopiedField(field);
      toast.showToast(`${field} copied`, 'success');
      setTimeout(() => setCopiedField(null), 2000);
    } else {
      toast.showToast('Couldn’t copy', 'error');
    }
  };

  const handleClearIdentity = () => {
    clearIdentity();
    toast.showToast('Removed from this browser', 'success');
    navigate('/');
  };

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const pubkey = getPublicKeyHex();
      await saveSettings(pubkey, {
        lnAddress,
        autoWithdrawThreshold: threshold,
        storefrontEnabled,
      });
      toast.showToast('Saved', 'success');
      setSavedLnAddress(lnAddress);
      setSavedThreshold(threshold);
      setSettingsChanged(false);
    } catch (err) {
      toast.showToast(err instanceof Error ? err.message : 'Couldn’t save. Try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectBlossomPreset = (url: string) => {
    setBlossomServer(url);
    setBlossomServerState(url);
    setCustomBlossomUrl('');
    setBlossomUrlError('');
    toast.showToast('Server saved', 'success');
  };

  const handleCustomBlossomSubmit = () => {
    if (!customBlossomUrl.trim()) return;
    let url = customBlossomUrl.trim();
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const result = validateBlossomUrl(url);
    if (!result.valid) {
      setBlossomUrlError(result.error || 'Invalid URL');
      return;
    }
    const normalized = url.replace(/\/+$/, '');
    if (normalized === blossomServer) {
      setBlossomUrlError('');
      return;
    }
    // If it matches a preset, select that preset instead
    const matchingPreset = PRESET_BLOSSOM_SERVERS.find((s) => s.url === normalized);
    if (matchingPreset) {
      handleSelectBlossomPreset(matchingPreset.url);
      return;
    }
    setBlossomServer(normalized);
    setBlossomServerState(normalized);
    setCustomBlossomUrl(normalized);
    setBlossomUrlError('');
    toast.showToast('Server saved', 'success');
  };

  const handleToggleStorefront = async () => {
    const newValue = !storefrontEnabled;
    setSavingStorefront(true);
    setStorefrontEnabled(newValue);
    try {
      const pubkey = getPublicKeyHex();
      await saveSettings(pubkey, {
        lnAddress: savedLnAddress,
        autoWithdrawThreshold: savedThreshold,
        storefrontEnabled: newValue,
      });
      toast.showToast(newValue ? 'Storefront on' : 'Storefront off', 'success');
    } catch (err) {
      setStorefrontEnabled(!newValue); // revert on failure
      toast.showToast(err instanceof Error ? err.message : 'Couldn’t update. Try again.', 'error');
    } finally {
      setSavingStorefront(false);
    }
  };

  const thresholdPresets = [100, 500, 1000, 5000, 10000];
  const isAutoSettleActive = savedLnAddress.trim() !== '' && savedThreshold > 0;

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: 'payments', label: 'Payments' },
    { id: 'account', label: 'Account' },
    { id: 'advanced', label: 'Advanced' },
  ];

  return (
    <div className="page">
      <SiteHeader compact />
      <main className="page-main">
        <div className="page-head">
          <div>
            <h1 className="page-title">Settings</h1>
          </div>
        </div>

        <div
          className="pay-tabs"
          style={{ gridTemplateColumns: 'repeat(3, 1fr)', maxWidth: 720 }}
          role="group"
          aria-label="Settings sections"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="settings-layout">
          <div className="min-h-[620px]">
            {/* Payments Tab */}
            {activeTab === 'payments' && (
              <div className="panel p-6 mb-7">
                <div className="flex items-center gap-2 mb-2">
                  <Zap className="w-5 h-5 text-warning" />
                  <h2 className="text-lg font-semibold text-ink">Auto-withdraw</h2>
                </div>
                <p className="text-muted text-sm mb-5">
                  Send earnings to your Lightning address when the balance reaches an amount.
                </p>

                {loadingSettings ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="w-5 h-5 animate-spin text-muted" />
                  </div>
                ) : settingsLoadFailed ? (
                  <div
                    role="alert"
                    className="bg-danger-soft border border-danger/25 rounded-xl p-4"
                  >
                    <p className="text-danger text-sm">Your settings didn’t load.</p>
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="mt-2 text-sm font-medium text-danger underline underline-offset-4"
                    >
                      Try again
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Lightning Address */}
                    <div className="mb-5">
                      <label
                        htmlFor="ln-address"
                        className="block text-sm font-medium text-ink mb-2"
                      >
                        Lightning address
                      </label>
                      <input
                        id="ln-address"
                        type="text"
                        value={lnAddress}
                        onChange={(e) => {
                          setLnAddress(e.target.value);
                          setSettingsChanged(true);
                        }}
                        placeholder="you@your-wallet.com"
                        className="w-full bg-paper border border-line rounded-xl p-4 text-ink font-mono text-sm placeholder-muted focus:border-warning"
                      />
                      <p className="text-muted text-xs mt-1.5 flex items-start gap-1">
                        <Lightbulb className="w-3.5 h-3.5 mt-0.5 shrink-0 text-warning" />
                        Looks like an email but comes from a bitcoin wallet app. A normal email
                        won’t work. Phone wallets that are offline can miss payments.
                      </p>
                    </div>

                    {/* Threshold */}
                    <div className="mb-5">
                      <label
                        htmlFor="payout-threshold"
                        className="block text-sm font-medium text-ink mb-2"
                      >
                        Withdraw when balance reaches
                      </label>
                      <div className="flex items-center gap-3 mb-3">
                        <input
                          id="payout-threshold"
                          type="number"
                          value={threshold || ''}
                          onChange={(e) => {
                            setThreshold(Math.max(0, parseInt(e.target.value) || 0));
                            setSettingsChanged(true);
                          }}
                          placeholder="0"
                          min="0"
                          className="w-32 bg-paper border border-line rounded-xl p-3 text-ink text-sm font-mono focus:border-warning"
                        />
                        <span className="text-muted text-sm">sats</span>
                      </div>

                      {/* Preset buttons */}
                      <div className="flex flex-wrap gap-2">
                        {thresholdPresets.map((preset) => (
                          <button
                            key={preset}
                            onClick={() => {
                              setThreshold(preset);
                              setSettingsChanged(true);
                            }}
                            aria-pressed={threshold === preset}
                            className="pill"
                          >
                            {preset.toLocaleString()} sats
                          </button>
                        ))}
                      </div>
                      {threshold > 0 && (
                        <p className="text-muted text-xs mt-2">
                          At {threshold.toLocaleString()} sats, your whole balance is sent, minus
                          the Lightning fee. If it fails, the sats stay here and we try again after
                          the next sale.
                        </p>
                      )}
                    </div>

                    {/* Save button */}
                    <button
                      onClick={handleSaveSettings}
                      disabled={saving || !settingsChanged}
                      className="btn-primary"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Saving…
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          Save
                        </>
                      )}
                    </button>
                    {isAutoSettleActive && (
                      <p className="text-muted text-xs mt-2">
                        To turn off, clear the address and save.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Account Tab */}
            {activeTab === 'account' && (
              <>
                <div className="panel p-6 mb-7">
                  {/* Public Storefront */}
                  <section className="settings-section">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-lilac flex items-center justify-center">
                          <Store className="w-5 h-5 text-ink" />
                        </div>
                        <div>
                          <h2 className="text-lg font-semibold text-ink">Public storefront</h2>
                          <p className="text-muted text-sm">
                            One public page with the stashes you pick.
                          </p>
                        </div>
                      </div>
                      <button
                        role="switch"
                        aria-checked={storefrontEnabled}
                        aria-label="Public storefront"
                        onClick={handleToggleStorefront}
                        disabled={savingStorefront || loadingSettings || settingsLoadFailed}
                        className="switch"
                      >
                        <span />
                      </button>
                    </div>
                    <div className="mt-4 pt-4 border-t border-line">
                      {storefrontEnabled && (
                        <p className="text-muted text-sm mb-3">
                          Your storefront:{' '}
                          <button
                            onClick={async () => {
                              const url = `${window.location.origin}/p/${identity.npub}`;
                              const success = await copyToClipboard(url);
                              if (success) {
                                toast.showToast('Storefront link copied', 'success');
                              }
                            }}
                            className="text-ink hover:text-brand underline transition-colors max-[480px]:inline-block max-[480px]:py-3"
                          >
                            {window.location.origin}/p/{identity.npub.slice(0, 12)}…
                          </button>
                        </p>
                      )}
                      <p className="text-muted text-xs">
                        Pick stashes with the shop icon in Your stashes. The link shows your public
                        key.
                      </p>
                    </div>
                  </section>

                  {/* Public Key */}
                  <section className="settings-section">
                    <div className="flex items-center gap-2 mb-4">
                      <Shield className="w-5 h-5 text-ink" />
                      <h2 className="text-lg font-semibold text-ink">Public key</h2>
                    </div>
                    <p className="text-muted text-sm mb-4">
                      Safe to share. It’s in your storefront link.
                    </p>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0 bg-paper border border-line rounded-xl p-4 font-mono text-sm text-ink break-all wrap-anywhere select-all">
                        {identity.npub}
                      </div>
                      <button
                        onClick={() => handleCopy(identity.npub, 'Public key')}
                        className="icon-button"
                        title="Copy public key"
                        aria-label="Copy public key"
                      >
                        {copiedField === 'Public key' ? (
                          <Check className="w-5 h-5 text-success" />
                        ) : (
                          <Copy className="w-5 h-5 text-ink" />
                        )}
                      </button>
                    </div>
                  </section>

                  {/* Recovery Token (nsec) */}
                  <section className="settings-section">
                    <div className="flex items-center gap-2 mb-4">
                      <AlertTriangle className="w-5 h-5 text-warning" />
                      <h2 className="text-lg font-semibold text-ink">Recovery key</h2>
                    </div>
                    <p className="text-muted text-sm mb-4">
                      Your login. <strong className="text-danger">Never share it.</strong> Anyone
                      who has it can withdraw your earnings.
                    </p>

                    <div className="flex items-center gap-3 mb-3">
                      <div className="flex-1 min-w-0 bg-paper border border-line rounded-xl p-4 font-mono text-sm text-ink">
                        <RecoveryKey value={identity.nsec} revealed={nsecRevealed} />
                      </div>
                      <button
                        onClick={() => handleCopy(identity.nsec, 'Recovery key')}
                        className="icon-button"
                        title="Copy recovery key"
                        aria-label="Copy recovery key"
                      >
                        {copiedField === 'Recovery key' ? (
                          <Check className="w-5 h-5 text-success" />
                        ) : (
                          <Copy className="w-5 h-5 text-ink" />
                        )}
                      </button>
                    </div>

                    <button
                      onClick={() => setNsecRevealed(!nsecRevealed)}
                      aria-pressed={nsecRevealed}
                      className="text-sm text-muted hover:text-ink transition-colors flex items-center gap-1.5 max-[480px]:min-h-11"
                    >
                      {nsecRevealed ? (
                        <>
                          <EyeOff className="w-4 h-4" />
                          Hide
                        </>
                      ) : (
                        <>
                          <Eye className="w-4 h-4" />
                          Show
                        </>
                      )}
                    </button>
                  </section>
                </div>

                {/* Danger Zone */}
                <div className="danger-zone">
                  <h2 className="text-lg font-semibold text-ink">Remove this account</h2>
                  <p className="text-muted text-sm mt-1 mb-4">
                    Removes it from this browser. You can only get back in with your recovery key.
                  </p>

                  {!showClearConfirm ? (
                    <button onClick={() => setShowClearConfirm(true)} className="btn-danger-ghost">
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                      Remove from this browser
                    </button>
                  ) : (
                    <div>
                      <p className="text-danger text-sm font-medium mb-4">
                        Saved your recovery key? Without it, this account is gone.
                      </p>
                      <div className="flex gap-3">
                        <button onClick={handleClearIdentity} className="btn-danger-ghost is-solid">
                          Yes, remove
                        </button>
                        <button onClick={() => setShowClearConfirm(false)} className="btn-quiet">
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Advanced Tab */}
            {activeTab === 'advanced' && (
              <div className="panel p-6 mb-7">
                <div className="flex items-center gap-2 mb-2">
                  <Server className="w-5 h-5 text-success" />
                  <h2 className="text-lg font-semibold text-ink">Blossom server</h2>
                </div>
                <p className="text-muted text-sm mb-5">
                  Blossom servers store your encrypted files.
                </p>

                {/* Preset server buttons */}
                <div className="mb-4">
                  <p id="blossom-presets-label" className="block text-sm font-medium text-ink mb-2">
                    Server
                  </p>
                  <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-labelledby="blossom-presets-label"
                  >
                    {PRESET_BLOSSOM_SERVERS.map((server) => (
                      <button
                        key={server.url}
                        onClick={() => handleSelectBlossomPreset(server.url)}
                        aria-pressed={blossomServer === server.url}
                        className="pill"
                      >
                        {server.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom URL input */}
                <div className="mb-4">
                  <label
                    htmlFor="custom-blossom-url"
                    className="block text-sm font-medium text-ink mb-2"
                  >
                    Or your own
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="custom-blossom-url"
                      type="text"
                      value={customBlossomUrl}
                      onChange={(e) => {
                        setCustomBlossomUrl(e.target.value);
                        setBlossomUrlError('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCustomBlossomSubmit();
                      }}
                      onBlur={() => {
                        if (customBlossomUrl.trim()) handleCustomBlossomSubmit();
                      }}
                      placeholder="your-blossom-server.com"
                      className="flex-1 bg-paper border border-line rounded-xl p-3 text-ink font-mono text-sm placeholder-muted focus:border-success/25"
                    />
                  </div>
                  {blossomUrlError && (
                    <p className="text-danger text-xs mt-1.5">{blossomUrlError}</p>
                  )}
                  <p className="text-muted text-xs mt-1.5">
                    Only use a server you’ve tested. Buyers must be able to reach it.
                  </p>
                </div>

                {/* Current server, only when it is not one of the presets above */}
                {!PRESET_BLOSSOM_SERVERS.some((s) => s.url === blossomServer) && (
                  <div className="bg-paper border border-line rounded-xl p-3 mb-4">
                    <p className="text-muted text-xs">
                      Current: <span className="text-ink font-mono">{blossomServer}</span>
                    </p>
                  </div>
                )}

                {/* Mirroring toggle — only show when there are backup servers to mirror to */}
                {PRESET_BLOSSOM_SERVERS.filter((s) => s.url !== blossomServer).length > 0 && (
                  <div className="flex items-center justify-between py-3 border-t border-line mt-2 mb-3">
                    <div>
                      <p className="text-sm font-medium text-ink">Backup copies</p>
                      <p className="text-muted text-xs mt-0.5">
                        Also store your file on other servers, in case one is down.
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        const next = !mirroringEnabled;
                        setMirroringEnabled(next);
                        setMirroringEnabledState(next);
                        toast.showToast(next ? 'Backup copies on' : 'Backup copies off', 'success');
                      }}
                      className="switch ml-4"
                      role="switch"
                      aria-checked={mirroringEnabled}
                      aria-label="Backup copies"
                    >
                      <span />
                    </button>
                  </div>
                )}

                <p className="text-muted text-xs flex items-start gap-1">
                  <Lightbulb className="w-3.5 h-3.5 mt-0.5 shrink-0 text-success" />
                  Only changes new stashes.
                </p>
              </div>
            )}
          </div>
          <img
            key={activeTab}
            className="settings-art"
            src={
              {
                payments: '/art/valley/earnings.webp',
                account: '/art/valley/account.webp',
                advanced: '/art/valley/advanced.webp',
              }[activeTab]
            }
            alt=""
          />
        </div>
      </main>
    </div>
  );
}
