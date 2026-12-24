import { useEffect, useRef, type ReactNode } from 'react';

/** What a button in a sheet has opened: brought into view, however far down the button was. */
export function Opened({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // In braces: newer browsers answer with a promise, and an effect must not hand that back.
  useEffect(() => {
    void ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return <div ref={ref}>{children}</div>;
}
