import './art.css';

interface ArtProps {
  className?: string;
}

/** Small acorn glyph, the Stashu ornament. Takes the text colour. */
export function Acorn({ size = 24, className = '' }: ArtProps & { size?: number }) {
  return (
    <svg
      className={`art-acorn ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        d="M12 2.2c-.2 1.3.2 2.1 1.1 2.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M4.3 10.600c0-3.5 3.4-5.9 7.7-5.900s7.7 2.4 7.7 5.900c0 .9-.6 1.5-1.5 1.500H5.800c-.9 0-1.5-.6-1.5-1.500Z"
        fill="currentColor"
      />
      <path
        d="M6.4 14.200h11.200c-.3 3.9-2.7 7-5.6 7.7-2.9-.7-5.3-3.8-5.6-7.700Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const STATE_ART = {
  lost: '/art/state-lost.webp', // squirrel and a torn page: 404, missing stash, load errors
  locked: '/art/envelope.webp', // sealed envelope
  expired: '/art/state-expired.webp', // envelope with a timer tag
  broken: '/art/state-broken.webp', // cracked seal: the file failed its check
  closed: '/art/state-closed.webp', // shop with a closed sign: storefront off
};

/** One cut-paper picture for an empty, waiting or error state. */
export function StateArt({ kind, className = '' }: ArtProps & { kind: keyof typeof STATE_ART }) {
  return (
    <img className={`art art-piece ${className}`} src={STATE_ART[kind]} alt="" draggable={false} />
  );
}

/** Paper key on a round lilac stamp. */
export function KeyArt({ className = '' }: ArtProps) {
  return (
    <span className={`art art-keystamp ${className}`} aria-hidden="true">
      <img src="/art/key.webp" alt="" draggable={false} />
    </span>
  );
}

/** Empty paper folder with a ghost sheet, for "nothing here yet". */
export function EmptyFolderArt({ className = '' }: ArtProps) {
  return (
    <span className={`art art-folder ${className}`} aria-hidden="true">
      <img className="art-folder-back" src="/art/folder-back.webp" alt="" draggable={false} />
      <span className="art-folder-ghost" />
      <img className="art-folder-front" src="/art/folder-front.webp" alt="" draggable={false} />
    </span>
  );
}

/** The link leaving as a paper plane. */
export function LinkArt({ className = '' }: ArtProps) {
  return (
    <span className={`art art-link ${className}`} aria-hidden="true">
      <svg viewBox="0 0 200 150" fill="none">
        <path
          className="art-trail"
          d="M22 128c30-34 52 14 80-16s6-52 34-70"
          stroke="#344f3c"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="2 8"
        />
      </svg>
      <img src="/art/plane.webp" alt="" draggable={false} />
    </span>
  );
}

/** Three hand-drawn spark lines that draw themselves in. */
function Sparks() {
  return (
    <svg
      className="art-doodle is-sparks is-drawn"
      viewBox="0 0 40 40"
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        pathLength="1"
        d="M10 22 2 18M15 11 10 3M25 8l3-7"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** The unlock moment: the file slides out of its envelope. */
export function OpenedArt({ className = '' }: ArtProps) {
  return (
    <span className={`art art-opened ${className}`} aria-hidden="true">
      <img className="art-opened-sheet" src="/art/sheet-lilac.webp" alt="" draggable={false} />
      <span className="art-opened-lines" />
      <img className="art-opened-envelope" src="/art/envelope.webp" alt="" draggable={false} />
      <img className="art-opened-acorn" src="/art/acorn.webp" alt="" draggable={false} />
      <Sparks />
    </span>
  );
}

/**
 * The paper squirrel. Four poses live in one sprite sheet (sit, nibble, look
 * up, wave) and CSS steps through them. `busy` loops the nibble for loaders.
 */
export function Mascot({ className = '', busy = false }: ArtProps & { busy?: boolean }) {
  return <span className={`art-mascot ${busy ? 'is-busy' : ''} ${className}`} aria-hidden="true" />;
}
