'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, FileText, Landmark, Mail, Phone, Sparkles, UserRound } from 'lucide-react';

// The sign-in page's story (team add-on, from the "Sign-in page with animation"
// video shared in #general): a resident goes from confused by town meetings to
// "in the know" in five short scenes, above the town square drawing.
//   1. Town meetings are hard to follow.   (a pile of agenda papers)
//   2. Open Civic Radar.                   (a phone with the logo)
//   3. Get each meeting in plain words.    (a summary card)
//   4. Find the officials to contact.      (official cards, one contact)
//   5. Now you're in the know.             (a lightbulb and a checklist)
// It plays once (about 13 seconds) and stays on the last scene. A Pause / Play /
// Replay button controls it, and each dot jumps to its scene (and pauses there).
// People who ask for reduced motion see the last scene, standing still.
// variant "still" (the sign-up page) shows only the last scene, with no controls.
// variant "compact" (phones and upright tablets, where the panel is a short strip
// above the form) shows only the captions, fading one into the next, with Pause.

// Scene 4's contact card: a real official from the Salem directory. Kept here so
// the team can change it in one place. Shown with her initial, like the officials
// pages, rather than a drawn face.
export const FEATURED_OFFICIAL = { name: 'Alice Merkl', title: 'Presiding · Salem City Council' };

const SCENE_MS = 2700;
const START_DELAY_MS = 700; // let the town square start drawing first
const LAST = 4;

export const CAPTIONS = [
  'Town meetings are hard to follow.',
  'Open Civic Radar.',
  'Get each meeting in plain words.',
  'Find the officials to contact.',
  "Now you're in the know.",
];

// Each element's entrance delay, in seconds, as a CSS variable.
const at = (seconds: number) => ({ '--d': `${seconds}s` }) as React.CSSProperties;

type Pose = 'scratch' | 'phone' | 'wave';

// The resident: green sweater, brown hair. The right arm changes with the scene.
function Resident({ pose, happy }: { pose: Pose; happy: boolean }) {
  return (
    <svg viewBox="0 0 90 150" className="h-[132px] w-[80px] overflow-visible" aria-hidden="true">
      <ellipse cx="45" cy="144" rx="26" ry="4" fill="#1f3a2a" opacity="0.12" />
      {/* legs and shoes */}
      <rect x="33" y="100" width="9" height="40" rx="3" fill="#243b2c" />
      <rect x="48" y="100" width="9" height="40" rx="3" fill="#243b2c" />
      <rect x="30" y="137" width="14" height="6" rx="3" fill="#1b2b20" />
      <rect x="46" y="137" width="14" height="6" rx="3" fill="#1b2b20" />
      {/* left arm, down */}
      <rect x="20" y="58" width="9" height="40" rx="4.5" fill="#356b40" transform="rotate(6 24 58)" />
      <circle cx="21" cy="98" r="5" fill="#e8b48a" />
      {/* sweater */}
      <path d="M26 56 Q45 48 64 56 L66 104 Q45 108 24 104 Z" fill="#3f7a4a" />
      <path d="M38 54 L45 66 L52 54" fill="#f1ece0" stroke="#2f5d39" strokeWidth="1.4" />
      {/* right arm */}
      {pose === 'scratch' ? (
        <g className="story-scratch" style={{ transformOrigin: '64px 60px' }}>
          <rect x="60" y="22" width="9" height="40" rx="4.5" fill="#356b40" transform="rotate(14 64 60)" />
          <circle cx="58" cy="22" r="5" fill="#e8b48a" />
        </g>
      ) : pose === 'phone' ? (
        <g>
          <path d="M62 58 Q74 74 64 86" stroke="#356b40" strokeWidth="9" strokeLinecap="round" fill="none" />
          <rect x="60" y="70" width="11" height="19" rx="2.5" fill="#1b2b20" />
          <rect x="62" y="72.5" width="7" height="13" rx="1" fill="#9fd3a8" />
          <circle cx="63" cy="86" r="5" fill="#e8b48a" />
        </g>
      ) : (
        <g className="story-wave" style={{ transformOrigin: '64px 60px' }}>
          <rect x="62" y="22" width="9" height="40" rx="4.5" fill="#356b40" transform="rotate(-12 66 60)" />
          <circle cx="72" cy="22" r="5.5" fill="#e8b48a" />
        </g>
      )}
      {/* head */}
      <rect x="40" y="44" width="10" height="9" fill="#d9a077" />
      <circle cx="45" cy="32" r="16" fill="#e8b48a" />
      <circle cx="29.5" cy="33" r="3" fill="#e0a87f" />
      <circle cx="60.5" cy="33" r="3" fill="#e0a87f" />
      <path d="M29 30 Q28 13 45 13 Q62 13 61 30 Q58 21 45 21 Q34 21 29 30 Z" fill="#5a3a22" />
      <circle cx="39.5" cy="33" r="1.8" fill="#1b2b20" />
      <circle cx="50.5" cy="33" r="1.8" fill="#1b2b20" />
      {pose === 'scratch' ? (
        <>
          <path d="M36 27.5 L42 29" stroke="#5a3a22" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M54 27.5 L48 29" stroke="#5a3a22" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M40 41 Q45 38.5 50 41" stroke="#8a4b36" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </>
      ) : happy ? (
        <path d="M38.5 38.5 Q45 46 51.5 38.5 Z" fill="#8a4b36" />
      ) : (
        <path d="M40 39.5 Q45 43 50 39.5" stroke="#8a4b36" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      )}
    </svg>
  );
}

// A small person for the officials card.
function Official({ skin, hair, shirt, bun = false }: { skin: string; hair: string; shirt: string; bun?: boolean }) {
  return (
    <svg viewBox="0 0 40 44" className="h-10 w-9" aria-hidden="true">
      <path d="M6 44 Q6 30 20 30 Q34 30 34 44 Z" fill={shirt} />
      <path d="M16 30 L20 36 L24 30" fill="#f1ece0" />
      <circle cx="20" cy="18" r="9" fill={skin} />
      {bun ? <circle cx="20" cy="7" r="4" fill={hair} /> : null}
      <path d="M11 17 Q11 8 20 8 Q29 8 29 17 Q26 12 20 12 Q14 12 11 17 Z" fill={hair} />
      <circle cx="17" cy="19" r="1" fill="#1b2b20" />
      <circle cx="23" cy="19" r="1" fill="#1b2b20" />
    </svg>
  );
}

const CARD = 'rounded-xl bg-white/95 shadow-[0_6px_18px_-8px_rgba(31,58,42,0.35)] ring-1 ring-black/5';

function Papers() {
  return (
    <div className="relative h-[130px] w-[170px]">
      <div className={`story-pop absolute left-8 top-4 h-[104px] w-[78px] rotate-[8deg] ${CARD}`} style={at(0.1)} />
      <div className={`story-pop absolute left-5 top-6 h-[104px] w-[78px] -rotate-[4deg] ${CARD}`} style={at(0.2)} />
      <div className={`story-pop absolute left-6 top-5 flex h-[104px] w-[78px] flex-col gap-1.5 p-2.5 ${CARD}`} style={at(0.3)}>
        {[90, 70, 85, 60, 80, 50].map((w, i) => (
          <span key={i} className="block h-[3px] rounded bg-fg/15" style={{ width: `${w}%` }} />
        ))}
        <svg viewBox="0 0 60 40" className="story-scribble absolute left-2 top-8 h-12 w-14" aria-hidden="true">
          <path d="M10 22 C10 6 46 4 46 20 C46 34 18 36 16 24 C14 14 36 12 36 22" stroke="#33473b" strokeWidth="2" fill="none" strokeLinecap="round" pathLength={1} />
        </svg>
      </div>
      {[
        { text: 'Motion to table', cls: 'left-0 top-0 -rotate-[6deg]', d: 0.6 },
        { text: '§ 12-4(b)', cls: 'right-0 -top-2 rotate-[5deg]', d: 0.9 },
        { text: 'Consent agenda', cls: 'right-0 top-[68px] -rotate-[3deg]', d: 1.2 },
        { text: "Item 7a, cont'd", cls: 'left-2 bottom-0 rotate-[4deg]', d: 1.5 },
      ].map((tag) => (
        <span
          key={tag.text}
          className={`story-tag absolute whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[9px] font-medium text-fg-muted shadow-sm ring-1 ring-black/10 ${tag.cls}`}
          style={at(tag.d)}
        >
          {tag.text}
        </span>
      ))}
    </div>
  );
}

function PhoneScreen() {
  return (
    <div className="story-rise relative" style={at(0.1)}>
      <span className="story-ring absolute left-1/2 top-[42%] h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent/30" style={at(0.7)} />
      <span className="story-ring absolute left-1/2 top-[42%] h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent/30" style={at(1.4)} />
      <div className="relative flex h-[128px] w-[74px] flex-col items-center justify-center gap-1.5 rounded-[18px] border-[3.5px] border-[#1b2b20] bg-white">
        <span className="story-pop grid h-9 w-9 place-items-center rounded-full bg-accent-strong text-lime" style={at(0.5)}>
          <Landmark className="h-4 w-4" strokeWidth={1.6} />
        </span>
        <span className="story-pop font-display text-[11px] leading-none text-fg" style={at(0.7)}>Civic Radar</span>
      </div>
    </div>
  );
}

function IconChain() {
  const icons = [CalendarDays, FileText, Sparkles];
  return (
    <div className="flex items-center gap-1">
      {icons.map((Icon, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 ? <span className="story-pop text-[10px] text-fg-muted" style={at(0.15 + i * 0.3)}>→</span> : null}
          <span className={`story-pop grid h-7 w-7 place-items-center rounded-lg ${CARD}`} style={at(0.1 + i * 0.3)}>
            <Icon className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.8} />
          </span>
        </span>
      ))}
    </div>
  );
}

function Summary() {
  return (
    <div className="flex flex-col items-start gap-2">
      <IconChain />
      <div className={`story-rise w-[150px] px-3 py-2.5 ${CARD}`} style={at(0.9)}>
        <p className="text-[8px] font-semibold uppercase tracking-[0.14em] text-fg-muted">Summary</p>
        <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0">
          {['Sidewalk plan approved', 'Budget hearing Jan 8', 'Parking study tabled'].map((item, i) => (
            <li key={item} className="story-rise flex items-center gap-1.5 text-[10px] text-fg" style={at(1.2 + i * 0.35)}>
              <span className="h-1 w-1 rounded-full bg-fg" />
              {item}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Officials() {
  return (
    <div className="flex flex-col items-start gap-2">
      <div className={`story-rise flex gap-1.5 px-2 py-2 ${CARD}`} style={at(0.1)}>
        {[
          { skin: '#e8b48a', hair: '#7c7c7c', shirt: '#5f6f63' },
          { skin: '#8d5a3b', hair: '#2a1a12', shirt: '#3f7a4a', bun: true },
          { skin: '#6b4430', hair: '#1b1b1b', shirt: '#4a5d8a' },
        ].map((person, i) => (
          <span
            key={i}
            className={`flex flex-col items-center gap-1 rounded-lg px-1 pt-1 pb-1.5 ${i === 1 ? 'story-pick' : ''}`}
            style={i === 1 ? at(0.8) : undefined}
          >
            <Official {...person} />
            <span className="h-[3px] w-7 rounded bg-fg/15" />
          </span>
        ))}
      </div>
      <div className={`story-rise flex min-w-[168px] items-center gap-2 px-2 py-1.5 ${CARD}`} style={at(1.3)}>
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-wash font-display text-sm text-accent-strong">
          {FEATURED_OFFICIAL.name.trim()[0]}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block whitespace-nowrap text-[10px] font-semibold text-fg">{FEATURED_OFFICIAL.name}</span>
          <span className="block whitespace-nowrap text-[8px] text-fg-muted">{FEATURED_OFFICIAL.title}</span>
        </span>
        <Mail className="h-3 w-3 text-fg-muted" strokeWidth={1.8} />
        <Phone className="h-3 w-3 text-fg-muted" strokeWidth={1.8} />
      </div>
    </div>
  );
}

function Checklist() {
  const rows = [
    { Icon: CalendarDays, text: "What's coming up" },
    { Icon: Sparkles, text: 'What got decided' },
    { Icon: UserRound, text: 'Who to contact' },
  ];
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {rows.map(({ Icon, text }, i) => (
        <li key={text} className={`story-rise flex w-[158px] items-center gap-2 px-2 py-1.5 ${CARD}`} style={at(0.2 + i * 0.35)}>
          <span className="grid h-5 w-5 place-items-center rounded-md bg-accent-wash">
            <Icon className="h-3 w-3 text-fg-muted" strokeWidth={1.8} />
          </span>
          <span className="flex-1 whitespace-nowrap text-[10px] font-semibold text-fg">{text}</span>
          <svg viewBox="0 0 16 16" className="story-check h-3.5 w-3.5" style={at(0.55 + i * 0.35)} aria-hidden="true">
            <circle cx="8" cy="8" r="8" fill="#2f5d39" />
            <path d="M4.5 8.2 L7 10.5 L11.5 5.8" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </li>
      ))}
    </ul>
  );
}

function Scene({ index, still = false }: { index: number; still?: boolean }) {
  const pose: Pose = index === 0 ? 'scratch' : index === LAST ? 'wave' : 'phone';
  return (
    <div className={`story-scene flex flex-col items-center gap-3 ${still ? 'story-static' : ''}`}>
      <div className="flex min-h-[150px] items-end justify-center gap-5">
        <div className="relative">
          {index === 0 ? (
            <>
              <span className="story-wobble absolute -left-1 -top-1 font-display text-lg text-fg/60" style={at(0.3)}>?</span>
              <span className="story-wobble absolute left-12 -top-4 font-display text-sm text-fg/45" style={at(0.6)}>?</span>
            </>
          ) : null}
          {index === LAST ? (
            <svg viewBox="0 0 32 36" className="story-bulb absolute -top-8 left-9 h-8 w-7" style={at(0.1)} aria-hidden="true">
              {[[16, 1, 16, 5], [4, 6, 7, 9], [28, 6, 25, 9], [1, 16, 5, 16], [31, 16, 27, 16]].map(([x1, y1, x2, y2], i) => (
                <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#d9a400" strokeWidth="1.6" strokeLinecap="round" />
              ))}
              <path d="M16 9 C10.5 9 8 13 8 16.5 C8 20 11 21.5 11.5 25 L20.5 25 C21 21.5 24 20 24 16.5 C24 13 21.5 9 16 9 Z" fill="#ffd84d" stroke="#c99600" strokeWidth="1.2" />
              <rect x="12" y="26" width="8" height="5" rx="1.5" fill="#9aa39d" />
            </svg>
          ) : null}
          <Resident pose={pose} happy={index === LAST} />
        </div>
        <div className="flex min-h-[132px] items-center">
          {index === 0 ? <Papers /> : index === 1 ? <PhoneScreen /> : index === 2 ? <Summary /> : index === 3 ? <Officials /> : <Checklist />}
        </div>
      </div>
      <p className="story-rise text-sm font-semibold text-fg" style={at(0.2)}>{CAPTIONS[index]}</p>
    </div>
  );
}

export default function SignInStory({
  className = '',
  variant = 'play',
}: {
  className?: string;
  variant?: 'play' | 'still' | 'compact';
}) {
  const isStillVariant = variant === 'still';
  const [scene, setScene] = useState(isStillVariant ? LAST : 0);
  const [started, setStarted] = useState(isStillVariant);
  // paused: stays on this scene. frozen: also stops the scene's motion (the
  // Pause button). A dot only pauses, so the scene still plays in.
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState(false);
  const [still, setStill] = useState(isStillVariant);

  // Reduced motion: show the last scene, standing still.
  useEffect(() => {
    if (isStillVariant) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setScene(LAST);
      setStarted(true);
      return;
    }
    const timer = window.setTimeout(() => setStarted(true), START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isStillVariant]);

  // Advance one scene at a time; stop on the last one.
  useEffect(() => {
    if (!started || paused || still || scene >= LAST) return;
    const timer = window.setTimeout(() => setScene((s) => s + 1), SCENE_MS);
    return () => window.clearTimeout(timer);
  }, [started, paused, still, scene]);

  const finished = scene >= LAST;
  const control = finished ? 'Replay' : paused ? 'Play' : 'Pause';

  function onControl() {
    if (finished) {
      setScene(0);
      setPaused(false);
      setFrozen(false);
      setStill(false);
      setStarted(true);
    } else if (paused) {
      setPaused(false);
      setFrozen(false);
    } else {
      setPaused(true);
      setFrozen(true);
    }
  }

  // A dot shows its scene and pauses there, so it can be looked at.
  function showScene(index: number) {
    setStarted(true);
    setScene(index);
    setPaused(index < LAST);
    setFrozen(false);
  }

  if (variant === 'compact') {
    return (
      <div className={`flex flex-col items-center gap-1 text-center ${className}`}>
        <p aria-hidden="true" className="min-h-5 text-sm font-semibold text-fg">
          {started ? (
            <span key={scene} className="story-rise inline-block">
              {CAPTIONS[scene]}
            </span>
          ) : null}
        </p>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="flex gap-1">
            {CAPTIONS.map((caption, i) => (
              <span key={caption} className={`block h-1 rounded-full transition-all ${i === scene ? 'w-3 bg-accent' : 'w-1 bg-fg/25'}`} />
            ))}
          </span>
          <button
            type="button"
            onClick={onControl}
            aria-label={`${control} the sign-in animation`}
            className="min-h-6 rounded-md px-1.5 text-[11px] font-semibold text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {control}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={className}>
      <div
        aria-hidden="true"
        className={`origin-top ${isStillVariant ? 'scale-100 xl:scale-110' : 'scale-110 xl:scale-125'} ${frozen ? 'story-paused' : ''}`}
      >
        {started ? <Scene key={scene} index={scene} still={isStillVariant} /> : null}
      </div>
      {isStillVariant ? null : (
        <div className="mt-9 flex items-center justify-center gap-2 xl:mt-14">
          <span className="flex">
            {CAPTIONS.map((caption, i) => (
              <button
                key={caption}
                type="button"
                onClick={() => showScene(i)}
                aria-label={`Show scene ${i + 1} of ${CAPTIONS.length}: ${caption}`}
                aria-current={i === scene ? 'step' : undefined}
                className="group grid h-6 min-w-6 place-items-center rounded-full px-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span
                  className={`block h-1.5 rounded-full transition-all ${
                    i === scene ? 'w-4 bg-accent' : 'w-1.5 bg-fg/20 group-hover:bg-fg/45'
                  }`}
                />
              </button>
            ))}
          </span>
          <button
            type="button"
            onClick={onControl}
            aria-label={`${control} the sign-in animation`}
            className="rounded-md px-2 py-1 text-xs font-semibold text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {control}
          </button>
        </div>
      )}
    </div>
  );
}
