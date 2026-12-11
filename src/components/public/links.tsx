"use client";

import Link, { useLinkStatus } from "next/link";
import { useState } from "react";

// Every public page renders on request, so a plain <Link> only prefetches the shared layout and the
// click still waits a full round trip to the server. These links fetch the whole page ahead of time
// instead: always for the few navigation links, and on intent for rows in lists, where prefetching
// every visible row would spend the reader's data on pages they never open.

/** The link's label. While the navigation waits for the server it pulses; the CSS delays that, so a
 *  prefetched (instant) switch shows nothing. Must render inside a <Link>. */
export function LinkLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useLinkStatus();
  return <span className={className} data-link-pending={pending ? "" : undefined}>{children}</span>;
}

type LinkProps = React.ComponentProps<typeof Link>;

/** Prefetches the full page once the reader shows intent: pointer over it, keyboard focus or a touch. */
export function IntentLink({ onMouseEnter, onFocus, onTouchStart, ...props }: Omit<LinkProps, "prefetch">) {
  const [intent, setIntent] = useState(false);
  return <Link {...props} prefetch={intent}
    onMouseEnter={event => { setIntent(true); onMouseEnter?.(event); }}
    onFocus={event => { setIntent(true); onFocus?.(event); }}
    onTouchStart={event => { setIntent(true); onTouchStart?.(event); }} />;
}

/** A list row link: prefetched as soon as it is visible when `eager`, otherwise on intent. */
export function PageLink({ eager = false, ...props }: Omit<LinkProps, "prefetch"> & { eager?: boolean }) {
  return eager ? <Link {...props} prefetch /> : <IntentLink {...props} />;
}
