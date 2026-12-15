'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import {
  START_TOUR_EVENT,
  TOUR_STEPS,
  placeCard,
  shouldAutoStart,
  tourDoneKey,
  userIdFromToken,
} from '../../lib/tutorial';

// The guided tour (team add-on, YA). Mounted once in the signed-in layout. It
// starts on its own the first time a resident reaches the dashboard, and again
// when "Take the tour" in the sidebar is chosen. Finishing, skipping, or
// pressing Escape marks it done for this user.
//
// On wide screens each step dims the page and lights up its sidebar item. On
// phones the sidebar is folded into the menu, so the same steps show as
// centered cards.

type Spot = { top: number; left: number; width: number; height: number };

const PAD = 6; // space around the lit-up item
const CARD_WIDTH = 320;

function readUserId(): string | null {
  try {
    return userIdFromToken(localStorage.getItem('access_token'));
  } catch {
    return null;
  }
}

function isDone(userId: string): boolean {
  try {
    return localStorage.getItem(tourDoneKey(userId)) === 'true';
  } catch {
    return true; // storage blocked: don't keep showing it
  }
}

function markDone(userId: string | null) {
  if (!userId) return;
  try {
    localStorage.setItem(tourDoneKey(userId), 'true');
  } catch {
    // Storage can be blocked; the tour just closes.
  }
}

// The visible element for a step. The sidebar exists twice (wide screens and
// the phone menu), so pick the one that is actually on screen.
function findTarget(target: string | null): HTMLElement | null {
  if (!target) return null;
  const all = document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`);
  for (const element of all) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return element;
  }
  return null;
}

export function TourCard({
  index,
  onBack,
  onNext,
  onSkip,
  style,
  cardRef,
  primaryRef,
  inMenu = false,
}: {
  index: number;
  // The step's item isn't on screen (phones): say where to find it.
  inMenu?: boolean;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
  style?: React.CSSProperties;
  cardRef?: React.Ref<HTMLDivElement>;
  primaryRef?: React.Ref<HTMLButtonElement>;
}) {
  const step = TOUR_STEPS[index];
  const first = index === 0;
  const last = index === TOUR_STEPS.length - 1;
  const counted = TOUR_STEPS.length - 2; // the welcome and closing cards aren't counted

  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      style={{ width: CARD_WIDTH, ...style }}
      className="tour-card fixed z-[61] max-w-[calc(100vw-24px)] rounded-xl border border-line bg-card p-5 text-fg shadow-2xl"
    >
      <button
        type="button"
        onClick={onSkip}
        aria-label="Close the tour"
        className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full text-fg-muted hover:bg-raised hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      {!first && !last ? (
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">
          Step {index} of {counted}
        </p>
      ) : null}
      <h2 id="tour-title" className="mt-1 pr-8 font-display text-2xl font-normal leading-tight tracking-tight">
        {step.title}
      </h2>
      <p id="tour-body" className="mt-2 text-sm leading-relaxed text-fg-muted">
        {step.body}
        {inMenu ? <span className="mt-2 block font-semibold text-fg">Find it in the menu (☰) at the top of the page.</span> : null}
      </p>
      <div className="mt-5 flex items-center gap-2">
        {first ? (
          <button type="button" onClick={onSkip} className="min-h-10 rounded-md px-3 text-sm font-semibold text-fg-muted hover:text-fg">
            Not now
          </button>
        ) : last ? null : (
          <button type="button" onClick={onBack} className="min-h-10 rounded-md px-3 text-sm font-semibold text-fg-muted hover:text-fg">
            Back
          </button>
        )}
        {!first && !last ? (
          <span aria-hidden="true" className="ml-1 flex gap-1">
            {Array.from({ length: counted }, (_, i) => (
              <span key={i} className={`h-1.5 rounded-full ${i + 1 === index ? 'w-3.5 bg-accent' : 'w-1.5 bg-fg/20'}`} />
            ))}
          </span>
        ) : null}
        <button
          ref={primaryRef}
          type="button"
          onClick={onNext}
          className="ml-auto min-h-10 rounded-md border border-accent-strong bg-accent-strong px-4 text-sm font-semibold text-on-dark hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {first ? 'Start the tour' : last ? 'Done' : 'Next'}
        </button>
      </div>
    </div>
  );
}

export default function Tutorial() {
  const pathname = usePathname();
  const router = useRouter();
  const [index, setIndex] = useState<number | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const open = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setIndex(0);
  }, []);

  const close = useCallback(() => {
    markDone(readUserId());
    setIndex(null);
    setSpot(null);
    setPosition(null);
    returnFocus.current?.focus?.();
  }, []);

  // First visit to the dashboard: start on its own.
  useEffect(() => {
    const userId = readUserId();
    if (index === null && shouldAutoStart(pathname, userId, userId ? isDone(userId) : true)) open();
    // Only when the page changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // "Take the tour" in the sidebar. The tour shows parts of the dashboard, so
  // from any other page it goes there first (the welcome card has no target,
  // so the dashboard is in place by the next step).
  useEffect(() => {
    const start = () => {
      if (window.location.pathname !== '/dashboard') router.push('/dashboard');
      open();
    };
    window.addEventListener(START_TOUR_EVENT, start);
    return () => window.removeEventListener(START_TOUR_EVENT, start);
  }, [open, router]);

  // Light up this step's item and place the card next to it; follow resizes.
  useLayoutEffect(() => {
    if (index === null) return;
    setPosition(null);
    const measure = () => {
      const element = findTarget(TOUR_STEPS[index].target);
      if (element) element.scrollIntoView({ block: 'nearest' });
      const rect = element?.getBoundingClientRect() ?? null;
      const lit = rect
        ? { top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }
        : null;
      setSpot(lit);
      const card = cardRef.current;
      const size = { width: card?.offsetWidth ?? CARD_WIDTH, height: card?.offsetHeight ?? 200 };
      setPosition(placeCard(lit, size, { width: window.innerWidth, height: window.innerHeight }));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [index]);

  // Focus the main button once the step's card is placed (it is hidden until then).
  const placed = position !== null;
  useEffect(() => {
    if (index !== null && placed) primaryRef.current?.focus();
  }, [index, placed]);

  // Escape closes; Tab stays in the card.
  useEffect(() => {
    if (index === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab' || !cardRef.current) return;
      const buttons = [...cardRef.current.querySelectorAll<HTMLElement>('button')];
      if (buttons.length === 0) return;
      const firstButton = buttons[0];
      const lastButton = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === firstButton) {
        event.preventDefault();
        lastButton.focus();
      } else if (!event.shiftKey && document.activeElement === lastButton) {
        event.preventDefault();
        firstButton.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [index, close]);

  if (index === null) return null;

  const next = () => (index >= TOUR_STEPS.length - 1 ? close() : setIndex(index + 1));
  const back = () => setIndex(Math.max(0, index - 1));

  return (
    <>
      {/* Dims the page. With a lit-up item, its huge shadow is the dimming and the item shows through. */}
      {spot ? (
        <div
          aria-hidden="true"
          className="tour-spot pointer-events-none fixed z-[60] rounded-lg ring-2 ring-lime"
          style={{ ...spot, boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.55)' }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 z-[60] bg-black/55" />
      )}
      {/* Blocks clicks on the page behind while the tour is open. */}
      <div aria-hidden="true" className="fixed inset-0 z-[60]" onClick={() => primaryRef.current?.focus()} />
      <TourCard
        key={index}
        index={index}
        onBack={back}
        onNext={next}
        onSkip={close}
        cardRef={cardRef}
        primaryRef={primaryRef}
        inMenu={TOUR_STEPS[index].target !== null && !TOUR_STEPS[index].onDashboard && spot === null}
        style={position ? { top: position.top, left: position.left } : { visibility: 'hidden' }}
      />
    </>
  );
}
