/** Small, single-color controls drawn on the same pixel grid as the titles. */
const paths = {
  moon: 'M6 1h5v2H9v2H8v4h2v2h4V9h1v4h-2v1h-2v1H6v-1H4v-1H3v-2H2V6h1V4h1V3h2zM13 2h1v2h2v1h-2v2h-1V5h-2V4h2z',
  sun: 'M7 0h2v3H7zM7 13h2v3H7zM0 7h3v2H0zM13 7h3v2h-3zM2 2h2v2H2zM12 2h2v2h-2zM2 12h2v2H2zM12 12h2v2h-2zM6 4h4v1h1v1h1v4h-1v1h-1v1H6v-1H5v-1H4V6h1V5h1z',
  gamepad:
    'M3 3h4v1h2V3h4v1h1v2h1v3h1v4h-1v1h-3v-1h-1v-1H5v1H4v1H1v-1H0V9h1V6h1V4h1zM4 6v1H3v2h1v1h2V9h1V7H6V6zM11 6v2h2V6zM9 8v2h2V8z',
  key: 'M3 1h5v1h1v1h1v5h1v1h2v2h2v4h-4v-2H9v-2H7v-1H3V9H2V8H1V3h1V2h1zm1 3v3h3V4z',
  play: 'M3 1h2v1h2v1h1v1h2v1h1v1h2v1h1v2h-1v1h-2v1h-1v1H8v1H7v1H5v1H3z',
  arrow:
    'M4 2h10v10h-2V6h-1v1h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H2v-2h1v-1h1v-1h1V9h1V8h1V7h1V6h1V5h1V4H4z',
  menu: 'M1 3h14v2H1zm0 4h14v2H1zm0 4h14v2H1z',
  close:
    'M2 2h2v1h1v1h1v1h1v1h2V5h1V4h1V3h1V2h2v2h-1v1h-1v1h-1v1h-1v2h1v1h1v1h1v1h1v2h-2v-1h-1v-1h-1v-1H9v-1H7v1H6v1H5v1H4v1H2v-2h1v-1h1v-1h1V9h1V7H5V6H4V5H3V4H2z',
  sparkle: 'M7 0h2v4h1v2h2v1h4v2h-4v1h-2v2H9v4H7v-4H6v-2H4V9H0V7h4V6h2V4h1z',
};

export function PixelIcon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
      <path fillRule="evenodd" d={paths[name]} />
    </svg>
  );
}
