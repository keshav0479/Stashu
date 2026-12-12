import { useState, useCallback, useEffect, useRef, type DragEvent, type ChangeEvent } from 'react';
import { MAX_FILE_MB, fileSizeError } from '../lib/fileSize';
import { ArrowUpRight, CheckCircle2, X } from 'lucide-react';
import { FileArt } from './art';

interface FileUploaderProps {
  selectedFile: File | null;
  onFileSelect: (file: File) => void;
  onFileClear?: () => void;
  disabled?: boolean;
  maxSizeMB?: number;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileUploader({
  selectedFile,
  onFileSelect,
  onFileClear,
  disabled = false,
  maxSizeMB = MAX_FILE_MB,
}: FileUploaderProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const thumbnail = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!selectedFile || !thumbnail.current) return;
    const url = URL.createObjectURL(selectedFile);
    thumbnail.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const handleFile = useCallback(
    (file: File) => {
      const sizeError = fileSizeError(file, maxSizeMB);
      setError(sizeError);
      if (!sizeError) onFileSelect(file);
    },
    [maxSizeMB, onFileSelect]
  );

  const clearFile = () => {
    setError(null);
    onFileClear?.();
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;

    const files = e.dataTransfer.files;
    if (files.length > 1) {
      setError('Drop one file at a time.');
    } else if (files.length) {
      handleFile(files[0]);
    }
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      handleFile(files[0]);
    }
  };

  // File selected — show rich preview
  if (selectedFile) {
    const fileType = selectedFile.type || 'application/octet-stream';
    return (
      <div className="w-full">
        <div className="studio-selected-file">
          <button
            type="button"
            onClick={clearFile}
            disabled={disabled}
            className="studio-remove-file"
            title="Remove file"
            aria-label="Remove selected file"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-4">
            {/* Thumbnail or icon */}
            {fileType.startsWith('image/') ? (
              <div className="w-16 h-16 rounded-xl overflow-hidden border border-line shrink-0">
                <img ref={thumbnail} alt="" className="w-full h-full object-cover" />
              </div>
            ) : (
              <FileArt className="studio-selected-icon" fileName={selectedFile.name} />
            )}

            {/* File info */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                <p className="text-ink font-medium truncate">{selectedFile.name}</p>
              </div>
              <p className="text-muted text-sm break-all">
                {formatSize(selectedFile.size)} •{' '}
                {selectedFile.name.includes('.')
                  ? selectedFile.name.split('.').pop()?.toUpperCase()
                  : 'FILE'}
              </p>
            </div>
          </div>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-danger text-sm text-center">
            {error}
          </p>
        )}
      </div>
    );
  }

  // Drop zone
  return (
    <div className="w-full">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`studio-dropzone ${isDragging ? 'is-dragging' : ''} ${disabled ? 'is-disabled' : ''}`}
      >
        <input
          type="file"
          aria-label="Choose a file for your stash"
          aria-describedby="file-size-hint"
          onChange={handleInputChange}
          disabled={disabled}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />

        <div className="dropzone-content">
          <img
            src="/art/valley/folder.webp"
            className="dropzone-art"
            width="88"
            height="88"
            alt=""
          />
          <p className="dropzone-title">
            {isDragging ? 'Release to add your file' : 'Drop a file here'}
          </p>
          <span className="dropzone-browse">
            or browse your files <ArrowUpRight size={15} />
          </span>
          <p id="file-size-hint" className="dropzone-hint">
            Any format up to {maxSizeMB} MB
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-danger text-sm text-center">
          {error}
        </p>
      )}
    </div>
  );
}
