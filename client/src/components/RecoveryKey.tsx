/** Keep the secret out of the DOM until revealed. Spaces let WebKit wrap the mask. */
export function RecoveryKey({ value, revealed }: { value: string; revealed: boolean }) {
  return revealed ? (
    <span className="select-all break-all wrap-anywhere">{value}</span>
  ) : (
    <>
      <span className="sr-only">Recovery key hidden</span>
      <span aria-hidden="true" className="select-none">
        ••••••• ••••••• ••••••• ••••••• ••••••• ••••••• ••••••• •••••••
      </span>
    </>
  );
}
