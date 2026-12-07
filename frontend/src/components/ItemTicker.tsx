import { useEffect, useRef, useState } from 'react';

export type TickerDirection = 'ltr' | 'rtl' | 'off';

interface ItemTickerProps {
  items: string[];
  direction?: TickerDirection;
  stagger?: number;
}

function reducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.preference === 'reduce-motion') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function ItemTicker({ items, direction = 'ltr', stagger = 0 }: ItemTickerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [visible, setVisible] = useState(false);
  const [expandable, setExpandable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const label = items.join(' · ');

  useEffect(() => {
    function measure() {
      const host = hostRef.current;
      const track = trackRef.current;
      if (!host || !track) return;
      setOverflow(track.scrollWidth - track.clientWidth > 2 || track.scrollWidth > host.clientWidth + 2);
      setExpandable(reducedMotion());
    }
    measure();
    const observer = new ResizeObserver(measure);
    if (hostRef.current) observer.observe(hostRef.current);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [label]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => setVisible(entries.some(entry => entry.isIntersecting)),
      { rootMargin: '48px' },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const animating = overflow && direction !== 'off' && visible && !reducedMotion();
  const duration = Math.max(8, Math.min(60, label.length * 0.22));

  return (
    <div
      ref={hostRef}
      className={`item-ticker${expanded ? ' ticker-expanded' : ''}${expandable ? ' ticker-expandable' : ''}`}
      data-animating={animating ? 'true' : 'false'}
      data-ticker-direction={direction === 'rtl' ? 'rtl' : 'ltr'}
      aria-label={`Purchased products: ${label}`}
      title={expandable ? label : undefined}
      onClick={event => {
        if (!expandable) return;
        event.stopPropagation();
        setExpanded(value => !value);
      }}
    >
      <div
        className="ticker-move"
        style={animating ? { animationDuration: `${duration}s`, animationDelay: `${-stagger * 1.7}s` } : undefined}
      >
        <span className="ticker-track" ref={trackRef}>{label}</span>
        {overflow ? <span className="ticker-track" aria-hidden="true">{label}</span> : null}
      </div>
    </div>
  );
}
