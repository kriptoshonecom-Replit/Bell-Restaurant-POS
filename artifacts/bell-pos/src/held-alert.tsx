import { BellRing } from 'lucide-react';

/** Blinking dot and swinging bell: something is on hold and waiting to be released. */
export function HeldAlert({ count }: { count: number }) {
  return <span className="held-alert" role="img" aria-label={`${count} on hold`} data-testid="held-alert"><span className="held-dot" /><BellRing size={15} className="held-bell" /><span aria-hidden="true">{count}</span></span>;
}
