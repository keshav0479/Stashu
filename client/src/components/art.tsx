import { PixelIcon } from './PixelIcon';
import './art.css';

interface ArtProps {
  className?: string;
}

const stateIcons = {
  lost: 'sign',
  expired: 'hourglass',
  broken: 'sign',
  closed: 'shop',
};

// Use the same cover on the seller's preview, storefront and buyer page.
// The file extension only selects an illustration. Never read the file here.
const covers = [
  [/\.(?:epub|mobi|azw3?|pdf)$/i, 'book'],
  [/\.(?:png|jpe?g|gif|webp|svg|avif|tiff?|bmp|heic|psd|ai)$/i, 'photo'],
  [/\.(?:mp3|flac|wav|ogg|aac|m4a|aiff?|mid|midi|opus)$/i, 'music'],
  [/\.(?:txt|md|rtf|docx?|odt|csv|xlsx?|pptx?)$/i, 'scroll'],
  [/\.(?:zip|tar|gz|7z|rar|xz|bz2)$/i, 'parcel'],
  [/\.(?:mp4|m4v|mkv|mov|webm|avi|mpg|mpeg)$/i, 'film'],
  [/\.(?:html?|css|jsx?|tsx?|json|xml|py|rs|go|sh|exe|dmg|apk)$/i, 'computer'],
] as const;

export function FileArt({ fileName = '', className = '' }: ArtProps & { fileName?: string }) {
  const icon = covers.find(([pattern]) => pattern.test(fileName))?.[1] ?? 'folder';
  return (
    <img
      className={`art ${className}`}
      src={`/art/valley/${icon}.webp`}
      alt=""
      draggable={false}
      width={100}
      height={100}
    />
  );
}

export function StateArt({ kind, className = '' }: ArtProps & { kind: keyof typeof stateIcons }) {
  return (
    <img
      className={`art ${className}`}
      src={`/art/valley/${stateIcons[kind]}.webp`}
      alt=""
      draggable={false}
    />
  );
}

export function Acorn({ size = 24, className = '' }: ArtProps & { size?: number }) {
  return (
    <img
      className={`art-acorn ${className}`}
      src="/art/valley/acorn.webp"
      alt=""
      width={size}
      height={size}
    />
  );
}

export function KeyArt({ className = '' }: ArtProps) {
  return (
    <span className={`art art-key ${className}`} aria-hidden="true">
      <img src="/art/valley/key.webp" width={120} height={120} alt="" draggable={false} />
      <PixelIcon name="sparkle" size={22} />
      <PixelIcon name="sparkle" size={15} />
    </span>
  );
}

export function EmptyFolderArt({ className = '' }: ArtProps) {
  return (
    <img className={`art ${className}`} src="/art/valley/empty.webp" alt="" draggable={false} />
  );
}

export function LinkArt() {
  return <img className="art art-link" src="/art/valley/letter.webp" alt="" draggable={false} />;
}

export function OpenedArt() {
  return <img className="art" src="/art/valley/chest.webp" alt="" draggable={false} />;
}

export function Mascot() {
  return <span className="art-mascot" aria-hidden="true" />;
}
