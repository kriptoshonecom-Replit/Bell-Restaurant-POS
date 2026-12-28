// Food waiting at the pass: a serving dome with a blinking dot.
export function Cloche({ size = 16 }: { size?: number }) {
  return <svg className="ready-cloche" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="5" r="1.8" /><path d="M4 17a8 8 0 0 1 16 0z" /><path d="M2 20.5h20" />
  </svg>;
}

export function ReadyAlert({ count }: { count: number }) {
  return <span className="ready-alert" role="img" aria-label={`${count} ready for pick up`} data-testid="ready-alert"><span className="ready-dot" /><Cloche /><span aria-hidden="true">{count}</span></span>;
}
