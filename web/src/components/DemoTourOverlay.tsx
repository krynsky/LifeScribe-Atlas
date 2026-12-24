import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Compass,
  ExternalLink,
  GitFork,
  Globe2,
  HeartPulse,
  Landmark,
  LayoutDashboard,
  LogOut,
  Sparkles,
  BarChart3,
  X,
} from 'lucide-react';
import { IS_DEMO_MODE } from '../lib/mediaUrls';

interface TourStep {
  id: string;
  route: string;
  badge: string;
  title: string;
  description: string;
  tip: string;
  icon: typeof LayoutDashboard;
  secondaryAction?: { label: string; route: string };
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'dashboard',
    route: '/dashboard',
    badge: 'Stop 1 of 7 · Overview',
    title: 'A 40-year archive at a glance',
    description:
      "You're browsing Alicia Smith's fictional archive (1986–2026) — photos, chats, emails, GPS routes, family tree, 11 years of finances, and 5 years of health records unified in one local app.",
    tip: 'Click any Life Domain, Top Person, photo, or "On This Day" memory to inspect it without leaving the page.',
    icon: LayoutDashboard,
  },
  {
    id: 'timeline',
    route: '/timeline',
    badge: 'Stop 2 of 7 · Timeline',
    title: 'Move from decades down to a single day',
    description:
      'Switch between Decade, Year, and Month zoom levels, explore the daily activity heatmap, or open the Chronological Feed to see photos, messages, locations, and vitals side by side.',
    tip: 'Try the "Year Review" tab for 2016 (Bainbridge ferry), 2018 (Kyoto), or 2024 (Abruzzo heritage trip).',
    icon: BarChart3,
  },
  {
    id: 'map',
    route: '/map',
    badge: 'Stop 3 of 7 · Interactive Map',
    title: 'Trips, GPS tracks & local-time gradients',
    description:
      'Pan across Seattle, Bainbridge Island, Kyoto, Napa Valley, Lisbon, and L\'Aquila (Italy). Points and tracks show local time at each destination, and clicking any pin opens the Inspector drawer right on the map.',
    tip: 'Open the Trips panel or switch map styles (Dark Navy, Satellite, Terrain) in the map controls.',
    icon: Globe2,
  },
  {
    id: 'reader',
    route: '/reader?person_id=person_sam',
    badge: 'Stop 4 of 7 · Unified Reader',
    title: 'Read across SMS, Slack, IRC, email & photos',
    description:
      'We filtered Reader to Sam Rivera — showing the July 16, 2016 Bainbridge ferry SMS, Seattle skyline photo, and 2018 Kyoto IRC chat together in one chronological feed.',
    tip: 'Open any chat log to toggle Slack, IRC, and Raw views with color-coded speakers, or try full-archive search.',
    icon: BookOpen,
    secondaryAction: { label: 'Open #waterfront-park Slack', route: '/reader?item=demo_slack_waterfront_2025' },
  },
  {
    id: 'family',
    route: '/family',
    badge: 'Stop 5 of 7 · Family & DNA',
    title: 'Four generations, Family Roots & 23andMe',
    description:
      'Import a GEDCOM family tree and 23andMe ancestry files to explore kinship across 4 generations, map migration arcs from Abruzzo, Dublin, and Munich, and inspect painted chromosome segments.',
    tip: 'Switch tabs across Family Tree, Family Roots (map), Milestones, and DNA Heritage.',
    icon: GitFork,
  },
  {
    id: 'health-finance',
    route: '/health',
    badge: 'Stop 6 of 7 · Health & Finance',
    title: 'Biometrics, labs, body map & 11-year ledger',
    description:
      'Follow Oura Ring sleep & HRV alongside annual Pacific Medical labs (watch LDL drop from 118 to 86 mg/dL) and click pins on the interactive Anatomy Body Map. Then check Finance for 1,438 transactions.',
    tip: 'Click any pin on the body map, or jump to Finance to compare Personal vs. Cascadia Spatial Studio spending.',
    icon: HeartPulse,
    secondaryAction: { label: 'Explore Finance (11 yrs)', route: '/finance' },
  },
  {
    id: 'chat',
    route: '/chat',
    badge: 'Stop 7 of 7 · Cited AI Chat',
    title: 'Ask questions — verify every citation',
    description:
      'In the local app, Atlas connects optionally to local Ollama/LM Studio or a cloud LLM. Here in the demo, try clicking a prompt or asking about Kyoto, Bainbridge Island, Abruzzo, or cholesterol labs.',
    tip: 'Every citation card opens the original source record right inside the Inspector drawer.',
    icon: Bot,
  },
];

interface DemoBannerProps {
  localDemoActive?: boolean;
  exitingLocalDemo?: boolean;
  onExitLocalDemo?: () => void;
}

export function DemoBannerAndTour({
  localDemoActive = false,
  exitingLocalDemo = false,
  onExitLocalDemo,
}: DemoBannerProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    if (!IS_DEMO_MODE) return false;
    try {
      return window.sessionStorage.getItem('lifescribe_demo_tour_dismissed') !== '1';
    } catch {
      return true;
    }
  });
  const [stepIdx, setStepIdx] = useState(0);

  // Keep active step indicator in sync when user manually navigates while tour is open
  useEffect(() => {
    if (!tourOpen) return;
    const match = TOUR_STEPS.findIndex((s) => location.pathname === s.route.split('?')[0]);
    if (match >= 0 && match !== stepIdx) {
      // Only sync if not on finance secondary view of step 5
      if (!(stepIdx === 5 && location.pathname === '/finance')) {
        setStepIdx(match);
      }
    }
  }, [location.pathname, tourOpen, stepIdx]);

  if (!IS_DEMO_MODE && !localDemoActive) return null;

  const step = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];
  const StepIcon = step.icon;

  const goToStep = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIdx));
    setStepIdx(clamped);
    setTourOpen(true);
    navigate(TOUR_STEPS[clamped].route);
  };

  const dismissTour = () => {
    setTourOpen(false);
    try {
      window.sessionStorage.setItem('lifescribe_demo_tour_dismissed', '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <>
      {/* Slim sticky demo status banner */}
      <div className="sticky top-0 z-30 border-b border-amber-300/80 bg-gradient-to-r from-amber-50 via-teal-50/70 to-amber-50 px-4 py-2 text-xs text-stone-800 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-800 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-2xs">
              <Sparkles className="h-3 w-3 text-amber-300" />
              {IS_DEMO_MODE ? 'Interactive Demo' : 'Sample Archive Active'}
            </span>
            <span className="text-stone-700">
              Exploring <strong className="font-semibold text-stone-900">Alicia Smith</strong>&apos;s fictional
              40-year archive (1986–2026)
              {IS_DEMO_MODE ? ' · Static preview, zero personal data' : ' · Isolated from your real archive'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!tourOpen) {
                  setTourOpen(true);
                } else {
                  dismissTour();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 shadow-2xs transition hover:bg-teal-50"
            >
              <Compass className="h-3.5 w-3.5 text-teal-700" />
              {tourOpen ? 'Hide Guided Tour' : `Guided Tour (${stepIdx + 1}/${TOUR_STEPS.length})`}
            </button>
            {IS_DEMO_MODE ? (
              <>
                <a
                  href="https://lifescribe.us/atlas"
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 transition hover:bg-stone-100"
                >
                  Back to Atlas
                </a>
                <a
                  href="https://github.com/krynsky/LifeScribe-Atlas"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-teal-900"
                >
                  Install Free
                  <ExternalLink className="h-3 w-3" />
                </a>
              </>
            ) : (
              onExitLocalDemo && (
                <button
                  type="button"
                  disabled={exitingLocalDemo}
                  onClick={onExitLocalDemo}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-stone-800 disabled:opacity-60"
                >
                  <LogOut className="h-3 w-3" />
                  {exitingLocalDemo ? 'Switching back…' : 'Exit Sample Archive'}
                </button>
              )
            )}
          </div>
        </div>
      </div>

      {/* Non-intrusive floating Guided Tour card */}
      {tourOpen && (
        <aside
          aria-label="Interactive Guided Tour"
          className="fixed right-4 bottom-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-teal-200/90 bg-white/98 p-4 shadow-2xl shadow-stone-900/15 backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-800 text-white">
                <StepIcon className="h-4 w-4" />
              </div>
              <div>
                <div className="text-[11px] font-semibold tracking-wide text-teal-700 uppercase">
                  {step.badge}
                </div>
                <h3 className="text-sm font-bold text-stone-900 leading-snug">{step.title}</h3>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissTour}
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              aria-label="Close guided tour"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-2.5 text-xs leading-relaxed text-stone-600">{step.description}</p>

          <div className="mt-2.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-2 text-[11px] leading-snug text-amber-950">
            <strong className="font-semibold">Try it:</strong> {step.tip}
          </div>

          {step.secondaryAction && (
            <button
              type="button"
              onClick={() => navigate(step.secondaryAction!.route)}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/80 px-3 py-1.5 text-xs font-semibold text-teal-900 transition hover:bg-teal-100"
            >
              {step.secondaryAction.route === '/finance' ? (
                <Landmark className="h-3.5 w-3.5" />
              ) : (
                <BookOpen className="h-3.5 w-3.5" />
              )}
              {step.secondaryAction.label}
            </button>
          )}

          {/* Step dots + Prev/Next */}
          <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
            <button
              type="button"
              disabled={stepIdx === 0}
              onClick={() => goToStep(stepIdx - 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 disabled:opacity-40"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Prev
            </button>

            <div className="flex items-center gap-1.5">
              {TOUR_STEPS.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => goToStep(idx)}
                  title={s.title}
                  aria-label={`Go to ${s.badge}`}
                  className={`h-2 rounded-full transition-all ${
                    idx === stepIdx ? 'w-5 bg-teal-700' : 'w-2 bg-stone-300 hover:bg-teal-400'
                  }`}
                />
              ))}
            </div>

            {stepIdx < TOUR_STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => goToStep(stepIdx + 1)}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-900"
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={dismissTour}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-900"
              >
                Explore Freely
              </button>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
