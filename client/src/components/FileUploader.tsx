import { useState, useCallback, useMemo, useEffect, type DragEvent, type ChangeEvent } from 'react';
import {
  ArrowUpRight,
  FileText,
  FileImage,
  FileVideo,
  FileAudio,
  FileArchive,
  FileCode,
  File as FileIcon,
  CheckCircle2,
  X,
} from 'lucide-react';

interface FileUploaderProps {
  onFileSelect: (file: File) => void;
  onFileClear?: () => void;
  disabled?: boolean;
  maxSizeMB?: number;
}

function getFileIcon(type: string) {
  if (type.startsWith('image/')) return <FileImage className="w-6 h-6 text-brand" />;
  if (type.startsWith('video/')) return <FileVideo className="w-6 h-6 text-brand" />;
  if (type.startsWith('audio/')) return <FileAudio className="w-6 h-6 text-brand" />;
  if (type === 'application/pdf') return <FileText className="w-6 h-6 text-danger" />;
  if (type.includes('zip') || type.includes('tar') || type.includes('rar') || type.includes('7z'))
    return <FileArchive className="w-6 h-6 text-warning" />;
  if (
    type.includes('json') ||
    type.includes('xml') ||
    type.includes('javascript') ||
    type.includes('html')
  )
    return <FileCode className="w-6 h-6 text-success" />;
  return <FileIcon className="w-6 h-6 text-muted" />;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileUploader({
  onFileSelect,
  onFileClear,
  disabled = false,
  maxSizeMB = 50,
}: FileUploaderProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  // Generate image preview URL (memoized, cleaned up via effect)
  const preview = useMemo(() => {
    if (!selectedFile || !selectedFile.type.startsWith('image/')) return null;
    return URL.createObjectURL(selectedFile);
  }, [selectedFile]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const validateFile = useCallback(
    (file: File): boolean => {
      const maxBytes = maxSizeMB * 1024 * 1024;
      if (file.size > maxBytes) {
        setError(`That file is over ${maxSizeMB} MB.`);
        return false;
      }
      setError(null);
      return true;
    },
    [maxSizeMB]
  );

  const handleFile = useCallback(
    (file: File) => {
      if (validateFile(file)) {
        setSelectedFile(file);
        onFileSelect(file);
      }
    },
    [validateFile, onFileSelect]
  );

  const clearFile = () => {
    setSelectedFile(null);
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
    if (files.length > 0) {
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
            {preview ? (
              <div className="w-16 h-16 rounded-xl overflow-hidden border border-line shrink-0">
                <img src={preview} alt="" className="w-full h-full object-cover" />
              </div>
            ) : (
              <div className="studio-selected-icon">{getFileIcon(fileType)}</div>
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
        {error && <p className="mt-3 text-danger text-sm text-center">{error}</p>}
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
          <div className="dropzone-paper-stack" aria-hidden="true">
            <span />
            <span />
            <FileIcon size={30} strokeWidth={1.3} />
          </div>
          <p className="dropzone-title">{isDragging ? 'Drop it.' : 'Drop a file here.'}</p>
          <span className="dropzone-browse">
            or browse your files <ArrowUpRight size={15} />
          </span>
          <p id="file-size-hint" className="dropzone-hint">
            Any file. Up to {maxSizeMB} MB.
          </p>
        </div>
      </div>

      {error && <p className="mt-3 text-danger text-sm text-center">{error}</p>}
    </div>
  );
}
