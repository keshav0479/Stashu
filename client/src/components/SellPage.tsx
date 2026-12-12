import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  LockKeyhole,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { StatePage } from './StatePage';
import { Acorn, FileArt, LinkArt } from './art';
import { StageList } from './StageList';
import './pages.css';
import { FileUploader } from './FileUploader';
import { SiteHeader } from './SiteHeader';
import '../sell.css';
import { RecoveryTokenModal } from './RecoveryTokenModal';
import { useToast } from './useToast';
import { useStash } from '../lib/useStash';
import { hasAcknowledgedRecovery, getOrCreateIdentity } from '../lib/identity';
import { copyToClipboard } from '../lib/clipboard';
import {
  DEFAULT_TEXT_LINE_LIMIT,
  DEFAULT_TEXT_MAX_BYTES,
  DEFAULT_TEXT_MAX_CHARS,
  DEFAULT_TEXT_PREVIEW_RATIO,
  MAX_TEXT_PREVIEW_CHARS,
  generatePreviewFromBytes,
  generatePreviewFromFile,
  isTextPreviewSupported,
  type GeneratedPreviewPayload,
  type TextLineLimit,
} from '../lib/generatedPreview';
import { decodeTextPreview } from '../lib/verifiedPreview';
import type { TextPreviewMetadata } from '../../../shared/types';
import { DOWNLOAD_WINDOW_OPTIONS, DEFAULT_DOWNLOAD_WINDOW_SECONDS } from '../../../shared/types';

type PeekMode = 'none' | 'auto' | 'excerpt';
type PreviewPresetId = 'shorter' | 'standard' | 'larger';
type QuickExcerptPosition = 'start' | 'middle' | 'end';

interface PreviewPreset {
  label: string;
  lineLimit: TextLineLimit;
  maxChars: number;
  maxPreviewRatio: number;
}

const MAX_EXCERPT_EDITOR_BYTES = 1024 * 1024;
const QUICK_PEEK_MAX_BYTES = 4 * 1024;
const LARGE_REVEAL_PERCENT = 15;
const LARGE_REVEAL_BYTES = 4 * 1024;
const textEncoder = new TextEncoder();

const PREVIEW_PRESETS: Record<PreviewPresetId, PreviewPreset> = {
  shorter: {
    label: 'Small',
    lineLimit: 4,
    maxChars: 800,
    maxPreviewRatio: 0.05,
  },
  standard: {
    label: 'Medium',
    lineLimit: DEFAULT_TEXT_LINE_LIMIT,
    maxChars: DEFAULT_TEXT_MAX_CHARS,
    maxPreviewRatio: DEFAULT_TEXT_PREVIEW_RATIO,
  },
  larger: {
    label: 'Large',
    lineLimit: 20,
    maxChars: MAX_TEXT_PREVIEW_CHARS,
    maxPreviewRatio: 0.3,
  },
};

function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).length;
}

function lineStartBefore(text: string, index: number): number {
  const newline = text.lastIndexOf('\n', Math.max(0, index - 1));
  return newline === -1 ? 0 : newline + 1;
}

function lineStartBeforeLastLines(text: string, lineCount: number): number {
  let index = text.length;
  for (let i = 0; i < lineCount; i += 1) {
    const newline = text.lastIndexOf('\n', Math.max(0, index - 2));
    if (newline === -1) return 0;
    index = newline + 1;
  }
  return index;
}

function lineEndAfter(text: string, start: number, lineCount: number): number {
  let end = start;
  for (let i = 0; i < lineCount; i += 1) {
    const newline = text.indexOf('\n', end);
    if (newline === -1) return text.length;

    if (i === lineCount - 1) {
      return text[newline - 1] === '\r' ? newline - 1 : newline;
    }

    end = newline + 1;
  }
  return end;
}

function limitTextByBytes(text: string, maxBytes: number): string {
  let bytes = 0;
  let output = '';

  for (const char of text) {
    const nextBytes = utf8ByteLength(char);
    if (bytes + nextBytes > maxBytes) break;
    bytes += nextBytes;
    output += char;
  }

  return output;
}

function limitTextByChars(text: string, maxChars: number): string {
  return Array.from(text).slice(0, maxChars).join('');
}

function buildQuickExcerpt(
  fileText: string,
  fileSize: number,
  position: QuickExcerptPosition,
  preset: PreviewPreset
): { offset: number; text: string } | null {
  const budget = Math.max(
    1,
    Math.min(QUICK_PEEK_MAX_BYTES, Math.floor(fileSize * preset.maxPreviewRatio))
  );
  const start =
    position === 'start'
      ? 0
      : position === 'middle'
        ? lineStartBefore(fileText, Math.floor(fileText.length / 2))
        : lineStartBeforeLastLines(fileText, preset.lineLimit);
  const end = lineEndAfter(fileText, start, preset.lineLimit);
  const text = limitTextByBytes(
    limitTextByChars(fileText.slice(start, end), preset.maxChars),
    budget
  );

  if (!text.trim()) return null;

  return {
    offset: utf8ByteLength(fileText.slice(0, start)),
    text,
  };
}

function isValidPrice(value: string): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) > 0 && Number.isSafeInteger(Number(value));
}

function formatPercent(value: number): string {
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round((bytes / 1024) * 10) / 10} KB`;
}

function compactCount(value: number): string {
  if (value < 10_000) return value.toLocaleString();
  return Intl.NumberFormat(undefined, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

function textStats(text: string): { bytes: number; chars: number; lines: number } {
  return {
    bytes: utf8ByteLength(text),
    chars: Array.from(text).length,
    lines: text.length === 0 ? 0 : text.split(/\r\n|\r|\n/).length,
  };
}

function getExcerptStats(
  excerpt: { text: string },
  fileSize: number,
  preset: PreviewPreset
): {
  bytes: number;
  chars: number;
  lines: number;
  percent: number;
  byteLimit: number;
  tooLarge: boolean;
} {
  const { bytes, chars, lines } = textStats(excerpt.text);
  const percent = fileSize > 0 ? Math.round((bytes / fileSize) * 1000) / 10 : 0;
  const byteLimit = Math.min(DEFAULT_TEXT_MAX_BYTES, Math.floor(fileSize * preset.maxPreviewRatio));
  const tooLarge =
    bytes > byteLimit || chars > preset.maxChars || lines > preset.lineLimit || bytes >= fileSize;

  return {
    bytes,
    chars,
    lines,
    percent,
    byteLimit,
    tooLarge,
  };
}

// Pre-computed confetti styles (module-level, generated once)
const CONFETTI_STYLES = Array.from({ length: 40 }, (_, i) => ({
  left: `${Math.random() * 100}%`,
  backgroundColor: ['#4884ff', '#ffd540', '#ff7638', '#5ec6ff', '#28c688', '#121c3b'][i % 6],
  animationDelay: `${Math.random() * 1.5}s`,
  animationDuration: `${2 + Math.random() * 2}s`,
  width: `${6 + Math.random() * 8}px`,
  height: `${6 + Math.random() * 8}px`,
}));

export function SellPage({
  droppedFile = null,
  onHandoff,
}: {
  droppedFile?: File | null;
  onHandoff?: (file: null) => void;
}) {
  const stash = useStash();
  const toast = useToast();
  const [selectedFile, setSelectedFile] = useState<File | null>(droppedFile);
  useEffect(() => {
    if (droppedFile) onHandoff?.(null);
  }, [droppedFile, onHandoff]);
  const [peekMode, setPeekMode] = useState<PeekMode>('none');
  const [previewPreset, setPreviewPreset] = useState<PreviewPresetId>('standard');
  const [showPreviewControls, setShowPreviewControls] = useState(false);
  const [generatedPreview, setGeneratedPreview] = useState<GeneratedPreviewPayload | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [fileText, setFileText] = useState<string | null>(null);
  const [quickExcerptPosition, setQuickExcerptPosition] = useState<QuickExcerptPosition | null>(
    null
  );
  const [selectedExcerpt, setSelectedExcerpt] = useState<{ offset: number; text: string } | null>(
    null
  );
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [priceError, setPriceError] = useState<string | null>(null);
  const [downloadWindowSeconds, setDownloadWindowSeconds] = useState<number>(
    DEFAULT_DOWNLOAD_WINDOW_SECONDS
  );
  const [linkCopied, setLinkCopied] = useState(false);
  const sealingRef = useRef<HTMLDivElement>(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(() => {
    getOrCreateIdentity();
    return !hasAcknowledgedRecovery();
  });

  const resetPreviewState = () => {
    setGeneratedPreview(null);
    setPreviewError(null);
    setFileText(null);
    setQuickExcerptPosition(null);
    setSelectedExcerpt(null);
    setPeekMode('none');
    setPreviewPreset('standard');
    setShowPreviewControls(false);
  };

  const handleFileSelect = (file: File) => {
    setSelectedFile(file);
    resetPreviewState();
  };

  const handleFileClear = () => {
    setSelectedFile(null);
    resetPreviewState();
  };

  const startAnother = () => {
    handleFileClear();
    setTitle('');
    setDescription('');
    setPrice('');
    setPriceError(null);
    setDownloadWindowSeconds(DEFAULT_DOWNLOAD_WINDOW_SECONDS);
    setLinkCopied(false);
    stash.reset();
  };

  const activePreviewPreset = PREVIEW_PRESETS[previewPreset];
  const textPreviewSupported = useMemo(
    () => (selectedFile ? isTextPreviewSupported(selectedFile.name, selectedFile.type) : false),
    [selectedFile]
  );

  useEffect(() => {
    if (!selectedFile) return;

    let cancelled = false;

    if (peekMode === 'excerpt') {
      if (selectedFile.size > MAX_EXCERPT_EDITOR_BYTES) {
        queueMicrotask(() => {
          if (cancelled) return;
          setGeneratedPreview(null);
          setFileText(null);
          setPreviewError('Pick the text works for files up to 1 MB.');
        });
        return () => {
          cancelled = true;
        };
      }

      selectedFile
        .text()
        .then((text) => {
          if (cancelled) return;
          setFileText(text);
          setPreviewError(null);
        })
        .catch((error) => {
          if (cancelled) return;
          setFileText(null);
          setPreviewError(error instanceof Error ? error.message : 'Could not read the file text.');
        });

      return () => {
        cancelled = true;
      };
    }

    generatePreviewFromFile(selectedFile, {
      mode: peekMode,
      lineLimit: activePreviewPreset.lineLimit,
      maxChars: activePreviewPreset.maxChars,
      maxPreviewRatio: activePreviewPreset.maxPreviewRatio,
    })
      .then((preview) => {
        if (cancelled) return;
        setGeneratedPreview(preview);
        setPreviewError(null);
      })
      .catch((error) => {
        if (cancelled) return;
        setGeneratedPreview(null);
        setPreviewError(error instanceof Error ? error.message : 'Could not make the sample.');
      });

    return () => {
      cancelled = true;
    };
  }, [selectedFile, activePreviewPreset, peekMode]);

  const quickExcerpt = useMemo(() => {
    if (peekMode !== 'excerpt' || !quickExcerptPosition || !fileText || !selectedFile) return null;

    return buildQuickExcerpt(
      fileText,
      selectedFile.size,
      quickExcerptPosition,
      activePreviewPreset
    );
  }, [peekMode, quickExcerptPosition, fileText, selectedFile, activePreviewPreset]);

  const selectedExcerptStats = useMemo(() => {
    if (!selectedExcerpt || !selectedFile) return null;

    return getExcerptStats(selectedExcerpt, selectedFile.size, activePreviewPreset);
  }, [selectedExcerpt, selectedFile, activePreviewPreset]);

  const manualPeekTooLarge = Boolean(
    !quickExcerptPosition && selectedExcerpt && selectedExcerptStats?.tooLarge
  );
  const selectedExcerptTooLargeMessage =
    previewPreset === 'larger'
      ? 'Too much text. Pick less. Your last sample is kept.'
      : 'Too much text. Pick less or choose a larger sample size. Your last sample is kept.';
  const activePeekExcerpt = quickExcerptPosition
    ? quickExcerpt
    : manualPeekTooLarge
      ? null
      : selectedExcerpt;

  useEffect(() => {
    if (!selectedFile || peekMode !== 'excerpt' || !activePeekExcerpt) {
      return;
    }

    let cancelled = false;

    selectedFile
      .arrayBuffer()
      .then((content) => {
        if (cancelled) return;
        const preview = generatePreviewFromBytes(
          {
            fileName: selectedFile.name,
            fileType: selectedFile.type,
            fileSize: selectedFile.size,
            content,
          },
          {
            mode: 'excerpt',
            lineLimit: activePreviewPreset.lineLimit,
            maxChars: activePreviewPreset.maxChars,
            maxPreviewRatio: activePreviewPreset.maxPreviewRatio,
            excerpt: activePeekExcerpt,
          }
        );
        setGeneratedPreview(preview);
        setPreviewError(null);
      })
      .catch((error) => {
        if (cancelled) return;
        setGeneratedPreview(null);
        setPreviewError(error instanceof Error ? error.message : 'Could not make the sample.');
      });

    return () => {
      cancelled = true;
    };
  }, [selectedFile, peekMode, activePeekExcerpt, activePreviewPreset]);

  const previewText = useMemo(
    () => (generatedPreview ? decodeTextPreview(generatedPreview) : undefined),
    [generatedPreview]
  );

  const previewStats = useMemo(() => {
    if (!generatedPreview || generatedPreview.kind !== 'text-peek') return null;

    const metadata = generatedPreview.metadata as TextPreviewMetadata;
    const chars = previewText ? Array.from(previewText).length : 0;
    const percent =
      generatedPreview.fileSize > 0
        ? Math.round((metadata.previewBytes / generatedPreview.fileSize) * 1000) / 10
        : 0;

    return {
      bytes: metadata.previewBytes,
      chars,
      lines: metadata.linesIncluded,
      percent,
    };
  }, [generatedPreview, previewText]);

  const liveExcerptPreviewText =
    peekMode === 'excerpt' && activePeekExcerpt ? activePeekExcerpt.text : undefined;
  const liveExcerptPreviewStats = useMemo(() => {
    if (!liveExcerptPreviewText || !selectedFile) return null;

    const stats = textStats(liveExcerptPreviewText);

    return {
      bytes: stats.bytes,
      chars: stats.chars,
      lines: stats.lines,
      percent:
        selectedFile.size > 0 ? Math.round((stats.bytes / selectedFile.size) * 1000) / 10 : 0,
    };
  }, [liveExcerptPreviewText, selectedFile]);
  const displayPreviewText = manualPeekTooLarge
    ? previewText
    : (liveExcerptPreviewText ?? previewText);
  const displayPreviewStats = manualPeekTooLarge
    ? previewStats
    : (liveExcerptPreviewStats ?? previewStats);
  const largeReveal =
    displayPreviewStats &&
    (displayPreviewStats.percent >= LARGE_REVEAL_PERCENT ||
      displayPreviewStats.bytes > LARGE_REVEAL_BYTES);
  const previewCardTitle = manualPeekTooLarge ? 'Current sample' : 'Sample';
  const previewCardHint = manualPeekTooLarge
    ? null
    : peekMode === 'auto'
      ? 'Buyers see the first lines. Use Pick the text to choose another part.'
      : 'Anyone with the link can read this.';
  const fileSummaryReason =
    generatedPreview?.kind === 'file-summary'
      ? (generatedPreview.metadata as { reason?: string }).reason
      : null;
  const fileSummaryText =
    fileSummaryReason === 'unsupported-type'
      ? {
          title: 'No sample for this file.',
          body: 'Buyers’ browsers still check the file after paying.',
        }
      : fileSummaryReason === 'decode-failed'
        ? {
            title: 'This file isn’t readable text.',
            body: 'Buyers’ browsers still check the file after paying.',
          }
        : fileSummaryReason === 'preview-would-reveal-file'
          ? {
              title: 'No sample: it would show too much of the file.',
              body: 'Buyers’ browsers still check the file after paying.',
            }
          : null;

  const commitExcerptSelection = (input: HTMLTextAreaElement) => {
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;

    // Clicking controls can collapse the browser selection. Keep the last
    // valid public preview instead of clearing it.
    if (!fileText || end <= start) return;

    const excerpt = {
      offset: utf8ByteLength(fileText.slice(0, start)),
      text: fileText.slice(start, end),
    };
    const stats = selectedFile
      ? getExcerptStats(excerpt, selectedFile.size, activePreviewPreset)
      : null;

    setSelectedExcerpt(excerpt);
    setQuickExcerptPosition(null);

    if (stats?.tooLarge) {
      setPreviewError(null);
      return;
    }

    setGeneratedPreview(null);
    setPreviewError(null);
  };

  const handleExcerptSelectionCommit = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    commitExcerptSelection(event.currentTarget);
  };

  const applyQuickExcerpt = (position: QuickExcerptPosition) => {
    if (!fileText || !selectedFile) return;

    const excerpt = buildQuickExcerpt(fileText, selectedFile.size, position, activePreviewPreset);

    if (!excerpt) {
      setPreviewError('No text found there. Try another part.');
      return;
    }

    setSelectedExcerpt(null);
    setQuickExcerptPosition(position);
    setGeneratedPreview(null);
    setPreviewError(null);
  };

  const handleSubmit = async () => {
    if (!selectedFile || !title.trim() || !price) return;

    const priceSats = Number(price);
    if (!isValidPrice(price)) {
      setPriceError('Enter a whole number of sats, greater than 0');
      return;
    }
    setPriceError(null);

    if (manualPeekTooLarge) {
      setPreviewError('Pick less text or a larger sample size.');
      return;
    }

    if (peekMode === 'excerpt' && !activePeekExcerpt) {
      setPreviewError('Pick some text, or choose First lines.');
      return;
    }

    await stash.createStash(selectedFile, {
      title: title.trim(),
      description: description || undefined,
      priceSats,
      downloadWindowSeconds,
      peekMode,
      previewLineLimit: activePreviewPreset.lineLimit,
      previewMaxChars: activePreviewPreset.maxChars,
      previewRatio: activePreviewPreset.maxPreviewRatio,
      peekExcerpt: activePeekExcerpt || undefined,
    });
  };

  const receiptPeek =
    peekMode !== 'none' && !previewError && displayPreviewText
      ? displayPreviewText.slice(0, 140)
      : '';
  const sealing = stash.status !== 'idle' && stash.status !== 'error' && stash.status !== 'done';

  useEffect(() => {
    if (sealing) sealingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [sealing]);

  // The success view replaces the form on the same route, so start it at the top.
  useEffect(() => {
    if (stash.status === 'done') window.scrollTo({ top: 0, behavior: 'instant' });
  }, [stash.status]);

  if (showRecoveryModal) {
    return <RecoveryTokenModal onComplete={() => setShowRecoveryModal(false)} />;
  }

  // Success state
  if (stash.status === 'done' && stash.shareUrl) {
    return (
      <>
        <div className="confetti-container">
          {CONFETTI_STYLES.map((style, i) => (
            <div key={i} className="confetti-piece" style={style} />
          ))}
        </div>

        <StatePage
          art={<LinkArt />}
          title={
            <>
              It’s live. <em>Share it.</em>
            </>
          }
          actions={
            <>
              <Link to="/dashboard" className="text-link">
                Your stashes <ArrowUpRight size={16} />
              </Link>
              <button
                onClick={startAnother}
                className="text-sm text-muted hover:text-ink max-[480px]:min-h-11"
              >
                Create another stash
              </button>
            </>
          }
        >
          <p>Anyone with this link can pay and unlock your file. Sales show up in Your stashes.</p>
          <div className="share-link">
            <code>{stash.shareUrl}</code>
            <button
              onClick={async () => {
                const success = await copyToClipboard(stash.shareUrl!);
                if (success) {
                  setLinkCopied(true);
                  toast.showToast('Link copied', 'success');
                } else {
                  toast.showToast('Couldn’t copy. Select the link and copy it.', 'error');
                }
              }}
              className="btn-primary"
            >
              {linkCopied ? <Check size={17} /> : <Copy size={17} />}
              {linkCopied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </StatePage>
      </>
    );
  }

  // Main upload form
  return (
    <div className="seller-studio">
      <SiteHeader compact />
      <main className="studio-main">
        <header className="studio-heading">
          <h1>
            Create a <em>stash.</em>
          </h1>
          <p>Choose your file and set a price to get a shareable link.</p>
        </header>
        <div className="studio-layout">
          <div className="studio-form">
            <fieldset disabled={sealing} className="contents">
              <div className="studio-section-label">
                <span aria-hidden="true">1</span>
                <h2>Your file</h2>
              </div>
              {/* File Upload */}
              <div className="mb-8">
                <FileUploader
                  selectedFile={selectedFile}
                  onFileSelect={handleFileSelect}
                  onFileClear={handleFileClear}
                  disabled={stash.status !== 'idle'}
                />
              </div>

              {selectedFile && (
                <div className="soft-appear mb-8">
                  <div className="mb-4">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-success" />
                      <h2 className="text-ink font-semibold">Free sample</h2>
                    </div>
                    <p className="mt-1 text-sm text-muted">
                      {textPreviewSupported
                        ? 'Let buyers read a short part before paying.'
                        : 'Samples work for text files only.'}
                    </p>
                  </div>

                  {!textPreviewSupported ? null : (
                    <>
                      <div className="mb-4 grid gap-2 sm:grid-cols-3">
                        {[
                          { label: 'No sample', value: 'none' as const },
                          { label: 'First lines', value: 'auto' as const },
                          { label: 'Pick the text', value: 'excerpt' as const },
                        ].map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={peekMode === option.value}
                            onClick={() => {
                              if (option.value === peekMode) return;

                              setPeekMode(option.value);
                              setGeneratedPreview(null);
                              setPreviewError(null);
                              if (option.value !== 'excerpt') {
                                setFileText(null);
                                setQuickExcerptPosition(null);
                                setSelectedExcerpt(null);
                              }
                            }}
                            className={`rounded-xl border-2 px-4 py-3 text-center transition-colors ${
                              peekMode === option.value
                                ? 'border-ink bg-ink text-paper'
                                : 'border-line bg-paper text-muted hover:border-ink hover:text-ink'
                            }`}
                          >
                            <span className="block text-sm font-semibold">{option.label}</span>
                          </button>
                        ))}
                      </div>

                      <div>
                        {peekMode !== 'none' && (
                          <div className="mb-4">
                            <button
                              type="button"
                              onClick={() => setShowPreviewControls((value) => !value)}
                              aria-expanded={showPreviewControls}
                              className="inline-flex items-center gap-2 text-sm font-medium text-muted transition-colors hover:text-ink max-[480px]:min-h-11"
                            >
                              <SlidersHorizontal className="h-4 w-4" />
                              Sample size
                            </button>

                            {showPreviewControls && (
                              <div className="soft-appear mt-3 rounded-xl border border-line bg-paper p-3">
                                <div className="grid gap-2 sm:grid-cols-3">
                                  {(Object.keys(PREVIEW_PRESETS) as PreviewPresetId[]).map(
                                    (presetId) => {
                                      const preset = PREVIEW_PRESETS[presetId];
                                      return (
                                        <button
                                          key={presetId}
                                          type="button"
                                          aria-pressed={previewPreset === presetId}
                                          onClick={() => {
                                            if (presetId === previewPreset) return;

                                            setPreviewPreset(presetId);
                                            setPreviewError(null);
                                          }}
                                          className={`rounded-xl border-2 px-4 py-2 text-center transition-colors max-[480px]:min-h-11 ${
                                            previewPreset === presetId
                                              ? 'border-ink bg-ink text-paper'
                                              : 'border-line text-muted hover:border-ink hover:text-ink'
                                          }`}
                                        >
                                          <span className="block text-sm font-semibold">
                                            {preset.label}
                                          </span>
                                        </button>
                                      );
                                    }
                                  )}
                                </div>
                                <p className="mt-3 text-xs text-muted">
                                  Up to {activePreviewPreset.lineLimit} lines,{' '}
                                  {activePreviewPreset.maxChars.toLocaleString()} characters or{' '}
                                  {formatPercent(activePreviewPreset.maxPreviewRatio * 100)} of the
                                  file ({formatBytes(DEFAULT_TEXT_MAX_BYTES)} max).
                                </p>
                              </div>
                            )}
                          </div>
                        )}

                        {peekMode === 'excerpt' && fileText !== null && (
                          <div className="soft-appear">
                            <p className="mb-2 text-xs text-muted">
                              Pick Start, Middle or End, or select text below.
                            </p>
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                              {[
                                { label: 'Start', value: 'start' as const },
                                { label: 'Middle', value: 'middle' as const },
                                { label: 'End', value: 'end' as const },
                              ].map((option) => (
                                <button
                                  key={option.value}
                                  type="button"
                                  onClick={() => applyQuickExcerpt(option.value)}
                                  className={`rounded-xl border-2 px-4 py-1.5 max-[480px]:min-h-11 text-sm font-medium transition-colors ${
                                    quickExcerptPosition === option.value
                                      ? 'border-ink bg-ink text-paper'
                                      : 'border-line text-ink hover:border-ink hover:text-ink'
                                  }`}
                                >
                                  {option.label}
                                </button>
                              ))}
                            </div>
                            <textarea
                              value={fileText}
                              aria-label="File text. Select the part buyers can read for free."
                              onMouseUp={handleExcerptSelectionCommit}
                              onKeyUp={handleExcerptSelectionCommit}
                              onTouchEnd={handleExcerptSelectionCommit}
                              readOnly
                              rows={8}
                              className="mb-4 w-full resize-none rounded-xl border border-line bg-paper p-4 text-sm text-ink selection:bg-brand/10 selection:text-brand focus:border-brand"
                              spellCheck={false}
                            />
                            {selectedExcerptStats?.tooLarge && (
                              <p className="soft-appear mb-3 rounded-lg border border-danger/25 bg-danger-soft p-3 text-xs text-danger">
                                {selectedExcerptTooLargeMessage}
                              </p>
                            )}
                          </div>
                        )}

                        {previewError ? (
                          <p className="text-danger text-sm">{previewError}</p>
                        ) : displayPreviewText !== undefined ? (
                          <>
                            <div className="soft-appear peek-card mt-0!">
                              <div className="peek-card-head text-success">
                                <ShieldCheck className="h-4 w-4" />
                                {previewCardTitle}
                              </div>
                              {previewCardHint && (
                                <p className="px-[18px] pt-3 text-xs text-muted">
                                  {previewCardHint}
                                </p>
                              )}
                              <pre
                                tabIndex={0}
                                className="mx-[18px] my-3 max-h-48 overflow-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-ink"
                              >
                                {displayPreviewText || 'Empty sample'}
                              </pre>
                            </div>
                            <div className="pt-3">
                              {displayPreviewStats ? (
                                <p className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
                                  <span className="tabular-nums">
                                    {displayPreviewStats.lines} line
                                    {displayPreviewStats.lines === 1 ? '' : 's'}
                                  </span>
                                  <span className="tabular-nums">
                                    {compactCount(displayPreviewStats.chars)} chars
                                  </span>
                                  <span className="tabular-nums">
                                    {formatPercent(displayPreviewStats.percent)} of the file
                                  </span>
                                </p>
                              ) : null}
                              {largeReveal && (
                                <p className="soft-appear mt-3 rounded-lg border border-warning/25 bg-warning-soft p-3 text-xs text-warning">
                                  That’s a big sample. Anyone with the link can read it for free.
                                </p>
                              )}
                            </div>
                          </>
                        ) : peekMode === 'auto' && fileSummaryText ? (
                          <div className="soft-appear flex items-start gap-3 rounded-xl bg-paper p-4">
                            <FileText className="mt-0.5 w-5 h-5 shrink-0 text-muted" />
                            <div>
                              <p className="text-ink text-sm">{fileSummaryText.title}</p>
                              <p className="text-muted text-xs mt-1">{fileSummaryText.body}</p>
                            </div>
                          </div>
                        ) : peekMode === 'auto' ? null : peekMode === 'excerpt' ? (
                          <div className="soft-appear flex items-start gap-3 rounded-xl bg-paper p-4">
                            <FileText className="mt-0.5 w-5 h-5 shrink-0 text-muted" />
                            <div>
                              <p className="text-ink text-sm">No text picked yet.</p>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Form Fields */}
              <div className="studio-section-label">
                <span aria-hidden="true">2</span>
                <h2>Name and price</h2>
              </div>
              <div className="space-y-6 mb-8">
                <div>
                  <label htmlFor="stash-title" className="block text-ink mb-2">
                    Title <span className="text-brand">*</span>
                  </label>
                  <input
                    id="stash-title"
                    type="text"
                    maxLength={200}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Field notes, volume 1"
                    className="input-field"
                  />
                </div>

                <div>
                  <label htmlFor="stash-description" className="block text-ink mb-2">
                    Description <span className="studio-optional">optional</span>
                  </label>
                  <textarea
                    id="stash-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={2000}
                    placeholder="What’s inside, in a line or two"
                    rows={3}
                    className="input-field resize-none"
                  />
                </div>

                <div>
                  <label htmlFor="stash-price" className="block text-ink mb-2">
                    Price <span className="text-brand">*</span>
                  </label>
                  <div className="price-field">
                    <input
                      id="stash-price"
                      type="number"
                      inputMode="numeric"
                      value={price}
                      onChange={(e) => {
                        setPrice(e.target.value);
                        if (isValidPrice(e.target.value)) setPriceError(null);
                      }}
                      placeholder="0"
                      min="1"
                      style={{ width: `${Math.max(7, price.length + 1)}ch` }}
                    />
                    <span aria-hidden="true">sats</span>
                  </div>
                  <div className="price-chips" role="group" aria-label="Price shortcuts">
                    {[210, 1000, 2100, 5000, 21000].map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        aria-pressed={price === String(amount)}
                        onClick={() => {
                          setPrice(String(amount));
                          setPriceError(null);
                        }}
                      >
                        {amount.toLocaleString()}
                      </button>
                    ))}
                  </div>
                  {priceError && <p className="mt-2 text-danger text-sm">{priceError}</p>}
                </div>

                <fieldset>
                  <legend className="block text-ink mb-2 text-sm font-medium">
                    Download again for
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {DOWNLOAD_WINDOW_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={downloadWindowSeconds === option.value}
                        onClick={() => setDownloadWindowSeconds(option.value)}
                        className={`rounded-xl border-2 px-4 py-3 text-center text-sm font-semibold transition-colors ${
                          downloadWindowSeconds === option.value
                            ? 'border-ink bg-ink text-paper'
                            : 'border-line bg-paper text-muted hover:border-ink hover:text-ink'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    How long buyers can download it again in the same browser. After that, they pay
                    again.
                  </p>
                </fieldset>
              </div>

              {sealing && (
                <div className="sealing" ref={sealingRef}>
                  <div className="sealing-art" aria-hidden="true">
                    <img src="/art/valley/letter.webp" alt="" />
                  </div>
                  <div>
                    <p className="sealing-title">Creating your stash</p>
                    <StageList
                      stages={[
                        'Encrypting in your browser',
                        'Uploading the sealed file',
                        'Creating your link',
                      ]}
                      current={['encrypting', 'uploading', 'creating'].indexOf(stash.status)}
                    />
                    <p className="mt-2 text-xs text-muted">Keep this tab open.</p>
                  </div>
                </div>
              )}

              {/* Error Display */}
              {stash.error && (
                <div
                  role="alert"
                  className="mb-6 bg-danger-soft border border-danger/25 rounded-xl p-4"
                >
                  <p className="text-danger">{stash.error}</p>
                  <button
                    type="button"
                    onClick={() => stash.reset()}
                    className="mt-2 text-sm font-medium text-danger underline underline-offset-4"
                  >
                    Try again
                  </button>
                </div>
              )}

              {/* Submit Button */}
              {!sealing && (
                <>
                  <button
                    onClick={handleSubmit}
                    disabled={!selectedFile || !title.trim() || !price || stash.status !== 'idle'}
                    className="btn-primary w-full"
                  >
                    Create stash <ArrowUpRight className="w-5 h-5" />
                  </button>
                  <p className="studio-submit-note">
                    <LockKeyhole size={13} /> The file is encrypted in your browser before upload.
                  </p>
                </>
              )}
            </fieldset>
          </div>
          <aside className="studio-sidebar" aria-label="What buyers see">
            <div className="studio-receipt">
              <div className="receipt-topline">
                <Acorn size={20} />
                <span>Buyer preview</span>
              </div>
              <div className="receipt-cover">
                <FileArt fileName={selectedFile?.name} />
              </div>
              <h2>{title.trim() || 'Untitled stash'}</h2>
              {description.trim() && <p className="receipt-description">{description}</p>}
              <div className="receipt-price">
                <span>Price</span>
                <strong className={isValidPrice(price) && price.length > 9 ? 'is-long' : undefined}>
                  {isValidPrice(price) ? Number(price).toLocaleString() : '—'} <small>sats</small>
                </strong>
              </div>
              <div className="receipt-peek">
                <span>{receiptPeek ? 'Free sample' : 'No sample'}</span>
                {receiptPeek && <p tabIndex={0}>{receiptPeek}</p>}
              </div>
            </div>
            <div className="studio-payment-note">
              <Zap size={15} /> Buyers pay in sats, with Lightning or Cashu.
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
