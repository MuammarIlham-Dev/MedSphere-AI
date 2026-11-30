import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  IoArrowForwardOutline,
  IoBedOutline,
  IoBodyOutline,
  IoCalendarOutline,
  IoCheckmarkCircle,
  IoChevronDownOutline,
  IoHeartOutline,
  IoLockClosedOutline,
  IoPulseOutline,
  IoSearchOutline,
  IoShieldCheckmarkOutline,
  IoSparklesOutline,
  IoStar,
  IoTimeOutline,
  IoVideocamOutline,
  IoWarningOutline,
  IoWaterOutline,
} from 'react-icons/io5';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/CustomSelect';
import {
  AI_SCENARIOS,
  BLOOD_COMPATIBILITY,
  DEPARTMENTS,
  FAQ_ITEMS,
  FEATURED_DOCTORS,
  NETWORK_METRICS,
  ROSTER_DOCTORS,
  SOS_STEPS,
  TRUST_PILLARS,
  UTILITY_SERVICES,
  WARD_HUBS,
  WORKSPACE_ROLES,
  type BloodGroup,
} from './landingData';

/* ───────────── Dual-Theme Oceanic / Sapphire Primitives ───────────── */

const OCEAN_CARD =
  'ocean-specular rounded-[24px] border border-slate-200/90 bg-white/90 shadow-[0_14px_38px_-12px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-cyan-300/[0.15] dark:bg-transparent dark:bg-gradient-to-br dark:from-[#05243d]/85 dark:via-[#041d33]/80 dark:to-[#031629]/85 dark:shadow-[0_18px_46px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(165,243,252,0.14)]';

const OCEAN_INNER =
  'rounded-2xl border border-slate-200/80 bg-slate-50/90 dark:border-cyan-300/15 dark:bg-[#021120]/85';

const PRIMARY_PILL_CTA =
  'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#06b6d4] via-[#0891b2] to-[#0284c7] font-semibold text-white shadow-[0_10px_28px_rgba(8,145,178,0.3)] transition hover:brightness-110 dark:from-[#7ef2eb] dark:via-[#34dff4] dark:to-[#0eb8ee] dark:text-[#021929] dark:shadow-[0_0_28px_rgba(34,211,238,0.38)]';

const GLASS_PILL_CTA =
  'inline-flex items-center justify-center gap-2 rounded-full border border-slate-300/90 bg-white/85 font-medium text-slate-800 shadow-sm backdrop-blur-md transition hover:border-cyan-500/50 hover:bg-white dark:border-cyan-200/25 dark:bg-[#041a2d]/65 dark:text-slate-100 dark:hover:border-cyan-300/50 dark:hover:bg-white/10';

const URGENT_PILL_CTA =
  'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#ff5c77] via-[#f43f5e] to-[#e11d48] font-semibold text-white shadow-[0_10px_26px_rgba(244,63,94,0.32)] transition hover:brightness-110 dark:shadow-[0_0_28px_rgba(244,63,94,0.42)]';

const ICON_ORBIT_BADGE =
  'flex items-center justify-center rounded-full border border-cyan-500/25 bg-cyan-50 text-[#0891b2] dark:border-cyan-400/25 dark:bg-[#073d5c]/90 dark:text-[#3ce5fa] dark:shadow-[0_0_20px_rgba(34,211,238,0.22)]';

function Reveal({
  children,
  delay = 0,
  className = '',
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const checkPosition = () => {
      if (el.getBoundingClientRect().top <= window.innerHeight + 120) {
        setSeen(true);
        return true;
      }
      return false;
    };

    if (checkPosition()) return;

    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting || checkPosition()) {
          io.disconnect();
          window.removeEventListener('scroll', onScroll);
        }
      },
      { threshold: 0.01, rootMargin: '120px 0px 120px 0px' },
    );

    const onScroll = () => {
      if (checkPosition()) {
        io.disconnect();
        window.removeEventListener('scroll', onScroll);
      }
    };

    io.observe(el);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${Math.min(delay, 60)}ms` }}
      className={`transition-all duration-300 ease-out motion-reduce:transition-none ${
        seen
          ? 'translate-y-0 opacity-100'
          : 'translate-y-4 opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100'
      } ${className}`}
    >
      {children}
    </div>
  );
}

function CountUp({ to, suffix = '', duration = 1400 }: { to: number; suffix?: string; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const [val, setVal] = useState(to);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!seen) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVal(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / duration);
      setVal(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seen, to, duration]);

  return (
    <span ref={ref} className="tabular-nums">
      {val}
      {suffix}
    </span>
  );
}

function EyebrowPill({
  label,
  tone = 'cyan',
}: {
  label: string;
  tone?: 'cyan' | 'rose';
}) {
  const isRose = tone === 'rose';
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] backdrop-blur-md ${
        isRose
          ? 'border-rose-500/25 bg-rose-50 text-rose-700 shadow-sm dark:border-rose-400/35 dark:bg-rose-950/60 dark:text-rose-200 dark:shadow-[0_0_22px_rgba(244,63,94,0.22)]'
          : 'border-cyan-600/20 bg-white/85 text-[#0e7490] shadow-sm dark:border-cyan-300/25 dark:bg-[#08354a]/75 dark:text-[#a5f3fc] dark:shadow-[0_0_22px_rgba(34,211,238,0.16)]'
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isRose ? 'animate-pulse bg-rose-500 dark:bg-rose-400' : 'bg-[#0891b2] dark:bg-[#46e8ff]'
        }`}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}

export function SectionHeader({
  eyebrow,
  title,
  titleAccent,
  text,
  align = 'center',
  tone = 'cyan',
}: {
  eyebrow: string;
  title: string;
  titleAccent?: string;
  text?: string;
  align?: 'center' | 'left';
  dark?: boolean;
  tone?: 'cyan' | 'rose';
}) {
  const isCentered = align === 'center';
  const accentGrad =
    tone === 'rose'
      ? 'from-[#e11d48] via-[#db2777] to-[#f43f5e] dark:from-[#ff7b8f] dark:via-[#f472b6] dark:to-[#fbcfe8]'
      : 'from-[#0891b2] via-[#2563eb] to-[#db2777] dark:from-[#5ce7fa] dark:via-[#c7c6f5] dark:to-[#f4b3d8]';

  return (
    <div className={isCentered ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
      <EyebrowPill label={eyebrow} tone={tone} />
      <h2
        className={`mt-4 font-display text-3xl font-extrabold leading-[1.1] tracking-[-0.03em] text-[#081b33] sm:text-4xl lg:text-[2.75rem] dark:text-white ${
          isCentered ? 'section-eyebrow-rule' : ''
        }`}
      >
        {title}
        {titleAccent && (
          <>
            {' '}
            <span className={`inline-block bg-gradient-to-r ${accentGrad} bg-clip-text text-transparent`}>
              {titleAccent}
            </span>
          </>
        )}
      </h2>
      {text && (
        <p className="mt-4 text-[15px] leading-7 text-slate-600 sm:text-base dark:text-[#9fb5c8]">
          {text}
        </p>
      )}
    </div>
  );
}

/* ───────────── 1. Unified Network Impact Bar ───────────── */

export function NetworkImpactBand() {
  return (
    <section
      aria-label="Platform capabilities at a glance"
      className="relative border-t border-slate-200/80 bg-[#eef6fb] dark:border-cyan-300/15 dark:bg-[#011428]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-500/35 to-transparent dark:via-[#38e8ff]/45"
      />
      <div className="container px-4 py-10 sm:py-12">
        <Reveal>
          <div className={`${OCEAN_CARD} grid grid-cols-1 divide-y divide-slate-200/80 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x dark:divide-cyan-300/15`}>
            {NETWORK_METRICS.map((m) => (
              <div key={m.label} className="px-6 py-5 sm:py-6">
                <div className="flex items-center justify-between gap-2">
                  <p className="bg-gradient-to-r from-[#0891b2] via-[#0284c7] to-[#4f46e5] bg-clip-text font-mono text-3xl font-bold tracking-tight text-transparent sm:text-[2.15rem] dark:from-[#7ef2eb] dark:via-[#4ae8f5] dark:to-[#c7c6f5]">
                    <CountUp to={m.value} suffix={m.suffix} />
                  </p>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[#0891b2] dark:bg-[#38e8ff] dark:shadow-[0_0_8px_rgba(56,232,255,0.85)]"
                  />
                </div>
                <p className="mt-2 font-display text-sm font-bold text-slate-900 dark:text-white">
                  {m.label}
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-[#94abbe]">{m.detail}</p>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ───────────── 2. About & Connected Care Architecture ───────────── */

export function AboutSection() {
  return (
    <section
      id="about"
      className="relative scroll-mt-20 overflow-hidden border-t border-slate-200/70 bg-[#f4f9fc] py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#011327]"
    >
      <div aria-hidden="true" className="ocean-grid pointer-events-none absolute inset-0 opacity-65" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          background:
            'radial-gradient(ellipse 46% 52% at 22% 52%, rgba(14, 165, 233, 0.14), transparent 70%)',
        }}
      />
      <div className="container relative px-4">
        <Reveal>
          <SectionHeader
            eyebrow="Connected Care"
            title="One clinical timeline."
            titleAccent="Zero repeated paperwork."
            text="From outpatient visits and diagnostic labs to ambulance dispatch and ICU admission, every step of your care moves together in real time."
          />
        </Reveal>

        <div className="mt-14 grid items-center gap-10 lg:grid-cols-12 lg:gap-14">
          {/* Left: Frosted frame around emergency/hospital photograph with integrated HUD */}
          <Reveal className="lg:col-span-7">
            <div className="relative">
              <div className={`${OCEAN_CARD} p-2.5`}>
                <div className="relative overflow-hidden rounded-[1.15rem] bg-slate-900 dark:bg-[#021120]">
                  <img
                    src="/images/landing/dept-emergency.webp"
                    alt="Hospital emergency bay and ambulance paramedics coordinating pre-arrival handoff"
                    width={1200}
                    height={805}
                    loading="lazy"
                    decoding="async"
                    className="h-[340px] w-full object-cover brightness-[0.96] contrast-[1.03] sm:h-[430px] dark:brightness-[0.94] dark:contrast-[1.04]"
                  />
                  <div className="pointer-events-none absolute inset-4 rounded-xl border border-white/25 dark:border-cyan-200/20" />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent dark:from-[#011327] dark:via-[#011327]/55" />

                  {/* Integrated Live Handoff HUD */}
                  <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/20 bg-slate-950/75 px-4 py-2.5 backdrop-blur-md sm:right-auto dark:border-cyan-300/20 dark:bg-[#021120]/80">
                    <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold text-emerald-300">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                      Pre-Arrival Handoff Active
                    </span>
                    <span className="font-mono text-[10.5px] text-slate-300 dark:text-[#9fb5c8]">ER Bay Synced</span>
                  </div>
                </div>
              </div>

              {/* Floating top-left telemetry badge */}
              <div className="mt-4 flex items-center gap-3 rounded-[16px] border border-slate-200/90 bg-white/95 px-4 py-3 shadow-xl backdrop-blur-md sm:absolute sm:-left-4 sm:top-6 sm:mt-0 dark:border-cyan-300/25 dark:bg-[#05243b]/90 dark:shadow-[0_12px_32px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(165,243,252,0.16)]">
                <span className={`${ICON_ORBIT_BADGE} h-10 w-10 shrink-0`}>
                  <IoShieldCheckmarkOutline className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-bold text-slate-950 dark:text-white">Verified Clinical Privacy</p>
                  <p className="text-[11px] text-slate-500 dark:text-[#94abbe]">Consent-gated Health ID</p>
                </div>
              </div>

              {/* Floating bottom-right metric card */}
              <div className="mt-3 flex items-center gap-5 rounded-[16px] border border-slate-200/90 bg-white/95 px-5 py-3.5 shadow-xl backdrop-blur-md sm:absolute sm:-bottom-5 sm:right-6 sm:mt-0 dark:border-cyan-300/25 dark:bg-[#05243b]/90 dark:shadow-[0_12px_32px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(165,243,252,0.16)]">
                <div>
                  <p className="font-mono text-lg font-bold text-[#0891b2] dark:text-[#4ae8f5]">1 ID</p>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-[#94abbe]">Portable Health Record</p>
                </div>
                <div className="h-8 w-px bg-slate-200 dark:bg-cyan-300/20" aria-hidden="true" />
                <div>
                  <p className="font-mono text-lg font-bold text-rose-600 dark:text-rose-400">24/7</p>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-[#94abbe]">Emergency Dispatch Sync</p>
                </div>
              </div>
            </div>
          </Reveal>

          {/* Right: Editorial highlight & clinical checklist */}
          <Reveal delay={120} className="lg:col-span-5">
            <div className={`${OCEAN_CARD} p-6`}>
              <div className="flex items-start gap-4">
                <div className={`${ICON_ORBIT_BADGE} h-12 w-12 shrink-0`}>
                  <IoHeartOutline className="h-6 w-6" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                    One Health ID. Every Care Setting.
                  </h3>
                  <p className="mt-1.5 text-sm leading-6 text-slate-600 dark:text-[#b3c7d8]">
                    Prescriptions, lab panels, imaging summaries, bed bookings, and allergy alerts
                    stay unified so clinicians never start from scratch.
                  </p>
                </div>
              </div>
            </div>

            <ul className="mt-7 space-y-3.5">
              {[
                'BMDC-verified doctors searchable by specialty, hospital & fee',
                'Live hospital ward & ICU bed availability before you travel',
                'In-clinic bookings & encrypted HD video consultations',
                'One-tap Emergency SOS, ambulance routing & blood network alerts',
              ].map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-3 text-sm font-medium text-slate-700 dark:text-[#d4e2ee]"
                >
                  <IoCheckmarkCircle
                    className="mt-0.5 h-5 w-5 shrink-0 text-[#0891b2] dark:text-[#3ce5fa]"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link to="/app/directory" className={`${PRIMARY_PILL_CTA} h-12 px-7 text-[15px]`}>
                Browse Specialists <IoArrowForwardOutline aria-hidden="true" />
              </Link>
              <Link to="/register" className={`${GLASS_PILL_CTA} h-12 px-6 text-[15px]`}>
                Create Health ID
              </Link>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ───────────── 3. Departments & Live Ward Capacity Spotlight ───────────── */

export function DepartmentsSection() {
  const [selectedHubId, setSelectedHubId] = useState(WARD_HUBS[0]!.id);
  const hub = WARD_HUBS.find((h) => h.id === selectedHubId) ?? WARD_HUBS[0]!;

  const capacityBars = [
    {
      label: 'Cardiac & ICU Beds',
      open: hub.icuOpen,
      total: hub.icuTotal,
      tone: 'bg-gradient-to-r from-rose-500 to-rose-400 shadow-[0_0_12px_rgba(244,63,94,0.35)] dark:shadow-[0_0_12px_rgba(244,63,94,0.55)]',
    },
    {
      label: 'Emergency Triage Bays',
      open: hub.erOpen,
      total: hub.erTotal,
      tone: 'bg-gradient-to-r from-amber-500 to-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.3)] dark:shadow-[0_0_12px_rgba(245,158,11,0.45)]',
    },
    {
      label: 'General & Step-Down Wards',
      open: hub.generalOpen,
      total: hub.generalTotal,
      tone: 'bg-gradient-to-r from-[#0891b2] to-[#22d3ee] dark:from-[#22d3ee] dark:to-[#7ef2eb] dark:shadow-[0_0_14px_rgba(56,232,255,0.5)]',
    },
  ];

  return (
    <section
      id="departments"
      className="relative scroll-mt-20 border-t border-slate-200/70 bg-white py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#01172d]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          background:
            'radial-gradient(ellipse 52% 48% at 78% 26%, rgba(6, 182, 212, 0.14), transparent 70%)',
        }}
      />
      <div className="container relative px-4">
        <Reveal>
          <SectionHeader
            eyebrow="Hospital Capacity & Departments"
            title="Live hospital readiness across"
            titleAccent="every core specialty."
            text="Inspect real-time ICU, trauma, and general ward openings by city—or jump straight to verified specialists in your department."
          />
        </Reveal>

        {/* Featured Split: Interactive Hospital Capacity & Triage Spotlight */}
        <Reveal delay={80}>
          <div className={`mt-14 grid items-center gap-8 p-6 sm:p-10 lg:grid-cols-12 ${OCEAN_CARD}`}>
            <div className="lg:col-span-5">
              <span className="inline-flex items-center gap-2 rounded-full border border-cyan-500/25 bg-cyan-50 px-3 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[#0e7490] dark:border-cyan-300/25 dark:bg-[#073a57]/80 dark:text-[#8ef7ff]">
                Live Admission Feed • Synced
              </span>
              <h3 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
                Know open ICU &amp; ward beds before you leave home.
              </h3>
              <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-[#9fb5c8]">
                Participating hospitals update open ICU, emergency, and inpatient beds in real time
                so families and ambulance teams never lose precious minutes at full ER gates.
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                {WARD_HUBS.map((h) => {
                  const active = h.id === hub.id;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setSelectedHubId(h.id)}
                      className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                        active
                          ? 'bg-gradient-to-r from-[#06b6d4] via-[#0891b2] to-[#0284c7] text-white shadow-[0_6px_18px_rgba(8,145,178,0.28)] dark:from-[#7ef2eb] dark:via-[#34dff4] dark:to-[#0eb8ee] dark:text-[#021929] dark:shadow-[0_0_20px_rgba(34,211,238,0.38)]'
                          : 'border border-slate-200 bg-slate-100/80 text-slate-600 hover:border-cyan-400 hover:text-slate-950 dark:border-cyan-300/20 dark:bg-[#021120]/70 dark:text-[#b7cbdc] dark:hover:border-cyan-300/45 dark:hover:text-white'
                      }`}
                    >
                      {h.city}
                    </button>
                  );
                })}
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3.5">
                <Link to="/app/bed-booking" className={`${PRIMARY_PILL_CTA} h-11 px-6 text-sm`}>
                  Request a Bed <IoArrowForwardOutline aria-hidden="true" />
                </Link>
                <span className="font-mono text-xs text-slate-500 dark:text-[#8da7bc]">{hub.handoffAvg}</span>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-50/95 p-6 text-slate-900 shadow-lg dark:border-cyan-300/20 dark:bg-[#021120]/95 dark:text-white dark:shadow-2xl">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-cyan-300/15">
                  <div>
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[#0891b2] dark:text-[#4ae8f5]">
                      Hospital Capacity Monitor
                    </p>
                    <p className="mt-1 font-display text-lg font-bold text-slate-950 dark:text-white">{hub.name}</p>
                  </div>
                  <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500 dark:bg-emerald-400" />
                    {hub.statusNote}
                  </span>
                </div>

                <div className="mt-6 space-y-5">
                  {capacityBars.map((bar) => {
                    const pct = Math.round((bar.open / bar.total) * 100);
                    return (
                      <div key={bar.label}>
                        <div className="mb-2 flex items-baseline justify-between text-xs">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">{bar.label}</span>
                          <span className="font-mono text-slate-500 dark:text-[#94abbe]">
                            <strong className="text-slate-950 dark:text-white">{bar.open}</strong> open of {bar.total} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${bar.tone}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-[11px] text-slate-500 dark:border-cyan-300/15 dark:text-[#8da7bc]">
                  <span>Live ward availability synced with participating hospital admission desks</span>
                  <Link
                    to="/app/bed-booking"
                    className="font-semibold text-[#0891b2] transition hover:text-[#0e7490] dark:text-[#5eead4] dark:hover:text-[#a5f3fc]"
                  >
                    Open bed portal →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </Reveal>

        {/* 6-Card Specialty Grid */}
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {DEPARTMENTS.map((dept, i) => {
            const Icon = dept.icon;
            return (
              <Reveal key={dept.id} delay={(i % 3) * 80}>
                <Link
                  to={`/app/directory?specialty=${encodeURIComponent(dept.specialtyQuery)}`}
                  className={`${OCEAN_CARD} group relative flex h-full flex-col overflow-hidden p-7 transition duration-300 after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-[2px] after:origin-left after:scale-x-0 after:bg-gradient-to-r after:from-[#0891b2] after:to-[#2563eb] after:transition-transform after:duration-300 hover:-translate-y-1 hover:border-cyan-400/50 hover:after:scale-x-100 dark:hover:border-cyan-300/35 dark:after:from-[#38e8ff] dark:after:to-[#c7c6f5]`}
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className={`${ICON_ORBIT_BADGE} h-14 w-14 transition group-hover:scale-105`}>
                      <Icon className="h-7 w-7" aria-hidden="true" />
                    </div>
                    <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 font-mono text-[10px] font-semibold text-slate-600 dark:border-cyan-300/20 dark:bg-[#021120]/75 dark:text-[#99f6e4]">
                      {dept.metricLabel}
                    </span>
                  </div>

                  <h3 className="mt-5 font-display text-xl font-bold text-slate-950 dark:text-white">{dept.title}</h3>
                  <p className="mt-2.5 flex-1 text-sm leading-6 text-slate-600 dark:text-[#9fb5c8]">{dept.description}</p>

                  <div className="mt-5 flex flex-wrap gap-1.5">
                    {dept.capabilities.map((cap) => (
                      <span
                        key={cap}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:border-cyan-300/15 dark:bg-[#021120]/70 dark:text-[#b7cbdc]"
                      >
                        {cap}
                      </span>
                    ))}
                  </div>

                  <div className="mt-6 flex items-center justify-between border-t border-slate-200/80 pt-4 text-xs font-semibold text-[#0891b2] dark:border-cyan-300/15 dark:text-[#4ae8f5]">
                    <span className="font-mono">{dept.specialists}</span>
                    <span className="inline-flex items-center gap-1 transition group-hover:translate-x-1">
                      Explore pathway <IoArrowForwardOutline aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ───────────── 4. Featured Services Showcase ───────────── */

export function ServicesSection() {
  return (
    <section
      id="services"
      className="relative scroll-mt-20 border-t border-slate-200/70 bg-[#f4f9fc] py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#011327]"
    >
      <div aria-hidden="true" className="ocean-grid pointer-events-none absolute inset-0 opacity-50" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          background:
            'radial-gradient(ellipse 46% 52% at 84% 58%, rgba(34, 211, 238, 0.12), transparent 70%)',
        }}
      />
      <div className="container relative px-4">
        <Reveal>
          <SectionHeader
            eyebrow="Clinical Services"
            title="From first visit to admission—"
            titleAccent="nothing gets lost."
            text="Appointments, HD video consultations, lab diagnostics, hospital beds, and urgent blood logistics all share one continuous patient record."
          />
        </Reveal>

        {/* 3 Uniform Editorial Preview-Header Cards */}
        <div className="mt-14 grid gap-6 lg:grid-cols-3">
          {/* Card 1: Precision Cardiology & Appointments */}
          <Reveal>
            <div className={`${OCEAN_CARD} group flex h-full flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:border-cyan-400/50 dark:hover:border-cyan-300/35`}>
              <div className="relative flex min-h-[13.5rem] flex-col justify-between overflow-hidden border-b border-slate-200/80 bg-[#eef7fc] p-5 text-slate-900 dark:border-cyan-300/15 dark:bg-[#021120] dark:text-white">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-[#0891b2] dark:text-[#4ae8f5]">
                    Cardiac Slot Sync • Live
                  </span>
                  <div className={`${ICON_ORBIT_BADGE} h-10 w-10 shrink-0`}>
                    <IoCalendarOutline className="h-[18px] w-[18px]" aria-hidden="true" />
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {['09:30', '10:15', '11:00', '14:30', '15:15', '16:00'].map((slot, idx) => (
                    <span
                      key={slot}
                      className={`rounded-xl border px-2 py-2 text-center font-mono text-xs font-semibold ${
                        idx === 2
                          ? 'border-cyan-500/40 bg-gradient-to-r from-[#06b6d4] via-[#0891b2] to-[#0284c7] text-white shadow-md dark:border-cyan-200/40 dark:from-[#7ef2eb] dark:via-[#34dff4] dark:to-[#0eb8ee] dark:text-[#021929] dark:shadow-[0_0_20px_rgba(34,211,238,0.4)]'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-cyan-300/15 dark:bg-white/[0.04] dark:text-slate-300'
                      }`}
                    >
                      {slot}
                    </span>
                  ))}
                </div>
                <p className="mt-3 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  ● Instant booking &amp; prior ECG linked
                </p>
              </div>
              <div className="flex flex-1 flex-col p-6">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#0891b2] dark:text-[#4ae8f5]">
                  Appointments &amp; Cardiology
                </p>
                <h3 className="mt-2 font-display text-xl font-bold text-slate-950 dark:text-white">
                  Instant Specialist Booking
                </h3>
                <p className="mt-2.5 flex-1 text-sm leading-6 text-slate-600 dark:text-[#9fb5c8]">
                  Compare in-clinic and video slots across verified hospitals, reserve your visit in
                  seconds, and walk in with your records ready.
                </p>
                <Link
                  to="/app/appointments"
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0891b2] transition hover:gap-2.5 hover:text-[#0e7490] dark:text-[#5ce7fa] dark:hover:text-[#9af9ff]"
                >
                  Open appointments <IoArrowForwardOutline aria-hidden="true" />
                </Link>
              </div>
            </div>
          </Reveal>

          {/* Card 2: Telemedicine Suites w/ Studio Doctor Portrait */}
          <Reveal delay={90}>
            <div className={`${OCEAN_CARD} group flex h-full flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:border-cyan-400/50 dark:hover:border-cyan-300/35`}>
              <div className="relative h-[13.5rem] overflow-hidden border-b border-slate-200/80 bg-slate-100 dark:border-cyan-300/15 dark:bg-[#021120]">
                <img
                  src="/images/landing/doctor-female.webp"
                  alt="Specialist clinician available for encrypted HD telemedicine consultation"
                  width={512}
                  height={512}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover object-top transition duration-500 group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-white via-white/45 to-transparent dark:from-[#041d33] dark:via-[#041d33]/55" />
                <span className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-white/90 px-3 py-1 font-mono text-[10px] font-semibold text-emerald-700 shadow-sm backdrop-blur dark:border-emerald-400/30 dark:bg-[#021120]/85 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500 dark:bg-emerald-400" />
                  HD Consult Room
                </span>
                <div className={`${ICON_ORBIT_BADGE} absolute right-5 top-4 h-10 w-10 bg-white/95 dark:bg-[#041d33]/90`}>
                  <IoVideocamOutline className="h-[18px] w-[18px]" aria-hidden="true" />
                </div>
              </div>
              <div className="flex flex-1 flex-col p-6">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#0891b2] dark:text-[#4ae8f5]">
                  Remote Consultations
                </p>
                <h3 className="mt-2 font-display text-xl font-bold text-slate-950 dark:text-white">
                  Encrypted HD Telemedicine
                </h3>
                <p className="mt-2.5 flex-1 text-sm leading-6 text-slate-600 dark:text-[#9fb5c8]">
                  Meet specialists face-to-face from home over encrypted video, with follow-up notes
                  and digital prescriptions saved straight to your timeline.
                </p>
                <Link
                  to="/app/consult"
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0891b2] transition hover:gap-2.5 hover:text-[#0e7490] dark:text-[#5ce7fa] dark:hover:text-[#9af9ff]"
                >
                  Enter video lobby <IoArrowForwardOutline aria-hidden="true" />
                </Link>
              </div>
            </div>
          </Reveal>

          {/* Card 3: Blood & Organ Lifesaving Logistics */}
          <Reveal delay={180}>
            <div className={`${OCEAN_CARD} group flex h-full flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:border-rose-400/50 dark:hover:border-rose-400/35`}>
              <div className="relative flex min-h-[13.5rem] flex-col justify-between overflow-hidden border-b border-rose-200/80 bg-gradient-to-br from-rose-50 via-[#fff7f8] to-slate-50 p-5 text-slate-900 dark:border-rose-400/20 dark:bg-gradient-to-br dark:from-[#200918] dark:via-[#0b1326] dark:to-[#021120] dark:text-white">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-rose-600 dark:text-rose-300">
                    Cold-Chain Matching • Verified
                  </span>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rose-300 bg-rose-100 text-rose-600 dark:border-rose-400/40 dark:bg-rose-500/20 dark:text-rose-300 dark:shadow-[0_0_20px_rgba(244,63,94,0.35)]">
                    <IoWaterOutline className="h-[18px] w-[18px]" aria-hidden="true" />
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-4 gap-2">
                  {(['O-', 'O+', 'A-', 'AB-'] as const).map((g) => (
                    <div
                      key={g}
                      className="rounded-xl border border-rose-200 bg-white py-2.5 text-center shadow-sm dark:border-rose-400/30 dark:bg-rose-500/15 dark:shadow-[0_0_16px_rgba(244,63,94,0.16)]"
                    >
                      <p className="font-mono text-sm font-bold text-slate-950 dark:text-white">{g}</p>
                      <p className="mt-0.5 font-mono text-[9px] text-rose-600 dark:text-rose-200">Linked</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  <IoBodyOutline className="h-4 w-4 text-rose-600 dark:text-rose-300" aria-hidden="true" />
                  <span>Verified hospital blood &amp; organ registry</span>
                </div>
              </div>
              <div className="flex flex-1 flex-col p-6">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-rose-600 dark:text-rose-400">
                  Lifesaving Logistics
                </p>
                <h3 className="mt-2 font-display text-xl font-bold text-slate-950 dark:text-white">
                  Blood &amp; Organ Registry
                </h3>
                <p className="mt-2.5 flex-1 text-sm leading-6 text-slate-600 dark:text-[#9fb5c8]">
                  Respond to urgent verified hospital blood requests, track donation eligibility,
                  and manage organ pledge consent with full transparency.
                </p>
                <Link
                  to="/app/blood-network"
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-rose-600 transition hover:gap-2.5 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                >
                  Open blood network <IoArrowForwardOutline aria-hidden="true" />
                </Link>
              </div>
            </div>
          </Reveal>
        </div>

        {/* 3 Horizontal Operational Utility Cards */}
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {UTILITY_SERVICES.map((u) => {
            const Icon = u.icon;
            return (
              <Link
                key={u.title}
                to={u.to}
                className={`${OCEAN_CARD} group flex items-start gap-4 p-5 transition hover:-translate-y-0.5 hover:border-cyan-400/50 dark:hover:border-cyan-300/35`}
              >
                <div className={`${ICON_ORBIT_BADGE} h-11 w-11 shrink-0`}>
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-[#0891b2] dark:text-[#67e8f9]">
                    {u.badge}
                  </span>
                  <h4 className="mt-0.5 font-display text-base font-bold text-slate-950 dark:text-white">{u.title}</h4>
                  <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-[#94abbe]">{u.subtitle}</p>
                </div>
                <IoArrowForwardOutline
                  className="mt-1 h-4 w-4 shrink-0 text-[#0891b2] transition group-hover:translate-x-1 dark:text-[#4ae8f5]"
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ───────────── 5. Interactive Specialist Directory Preview ───────────── */

export function DoctorFinderSection() {
  const [searchQuery, setSearchQuery] = useState('');
  const [specialty, setSpecialty] = useState('All');
  const [location, setLocation] = useState('All');

  const specialties = [
    'All',
    'Cardiology',
    'Neurology',
    'Pediatrics',
    'Orthopedics',
    'Internal Medicine',
    'Pathology & Diagnostics',
  ];
  const locations = ['All', 'Dhaka Central', 'Rajshahi', 'Chattogram'];

  const q = searchQuery.trim().toLowerCase();

  const filteredFeatured = useMemo(
    () =>
      FEATURED_DOCTORS.filter((d) => {
        if (specialty !== 'All' && d.specialty !== specialty) return false;
        if (location !== 'All' && d.location !== location) return false;
        if (
          q &&
          !`${d.name} ${d.specialty} ${d.hospital} ${d.credentials}`.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      }),
    [q, specialty, location],
  );

  const filteredRoster = useMemo(
    () =>
      ROSTER_DOCTORS.filter((d) => {
        if (specialty !== 'All' && d.specialty !== specialty) return false;
        if (location !== 'All' && d.location !== location) return false;
        if (
          q &&
          !`${d.name} ${d.specialty} ${d.hospital} ${d.credentials}`.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      }),
    [q, specialty, location],
  );

  const hasFilters = q !== '' || specialty !== 'All' || location !== 'All';
  const totalMatches = filteredFeatured.length + filteredRoster.length;
  const directoryHref =
    specialty !== 'All'
      ? `/app/directory?specialty=${encodeURIComponent(specialty)}`
      : '/app/directory';

  return (
    <section
      id="doctors"
      className="relative scroll-mt-20 border-t border-slate-200/70 bg-white py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#01172d]"
    >
      <div className="container px-4">
        <Reveal>
          <SectionHeader
            eyebrow="Specialist Directory"
            title="Book verified specialists"
            titleAccent="without the wait."
            text="Search BMDC-verified doctors by name, specialty, or city—compare clinic and video availability, then confirm your slot."
          />
        </Reveal>

        {/* Multi-Field Filter Bar */}
        <Reveal delay={80}>
          <div className={`mx-auto mt-12 max-w-5xl p-4 sm:p-6 ${OCEAN_CARD}`}>
            <div className="grid gap-4 md:grid-cols-[1.2fr_1fr_1fr_auto] md:items-end">
              <div>
                <label
                  htmlFor="landing-doc-search"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#c5d7e7]"
                >
                  Doctor or Hospital
                </label>
                <div className="relative">
                  <IoSearchOutline
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6f89a0]"
                    aria-hidden="true"
                  />
                  <input
                    id="landing-doc-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, hospital, credential..."
                    className="h-11 w-full rounded-xl border border-slate-300/90 bg-white pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0891b2] focus:outline-none dark:border-cyan-300/20 dark:bg-[#021120]/90 dark:text-white dark:placeholder:text-[#6f89a0] dark:focus:border-[#38e8ff]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="landing-doc-specialty"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#c5d7e7]"
                >
                  Medical Specialty
                </label>
                <Select value={specialty} onValueChange={setSpecialty}>
                  <SelectTrigger
                    id="landing-doc-specialty"
                    aria-label="Medical Specialty"
                    className="h-11 rounded-xl border-slate-300/90 bg-white px-3.5 text-sm text-slate-900 focus:ring-2 focus:ring-cyan-500/30 dark:border-cyan-300/20 dark:bg-[#021120]/90 dark:text-white dark:focus:ring-[#38e8ff]/35"
                  >
                    <SelectValue placeholder="All Specialties" />
                  </SelectTrigger>
                  <SelectContent className="border-slate-200 bg-white text-slate-800 shadow-2xl dark:border-cyan-300/25 dark:bg-[#041d31] dark:text-slate-100">
                    {specialties.map((s) => (
                      <SelectItem
                        key={s}
                        value={s}
                        className="text-slate-800 focus:bg-cyan-50 focus:text-slate-950 dark:text-slate-100 dark:focus:bg-cyan-400/15 dark:focus:text-white"
                      >
                        {s === 'All' ? 'All Specialties' : s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label
                  htmlFor="landing-doc-location"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#c5d7e7]"
                >
                  Regional Hub
                </label>
                <Select value={location} onValueChange={setLocation}>
                  <SelectTrigger
                    id="landing-doc-location"
                    aria-label="Regional Hub"
                    className="h-11 rounded-xl border-slate-300/90 bg-white px-3.5 text-sm text-slate-900 focus:ring-2 focus:ring-cyan-500/30 dark:border-cyan-300/20 dark:bg-[#021120]/90 dark:text-white dark:focus:ring-[#38e8ff]/35"
                  >
                    <SelectValue placeholder="All Locations" />
                  </SelectTrigger>
                  <SelectContent className="border-slate-200 bg-white text-slate-800 shadow-2xl dark:border-cyan-300/25 dark:bg-[#041d31] dark:text-slate-100">
                    {locations.map((loc) => (
                      <SelectItem
                        key={loc}
                        value={loc}
                        className="text-slate-800 focus:bg-cyan-50 focus:text-slate-950 dark:text-slate-100 dark:focus:bg-cyan-400/15 dark:focus:text-white"
                      >
                        {loc === 'All' ? 'All Locations' : loc}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-2">
                {hasFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSpecialty('All');
                      setLocation('All');
                    }}
                    className={`${GLASS_PILL_CTA} h-11 px-4 text-sm`}
                  >
                    Reset
                  </button>
                )}
                <Link
                  to={directoryHref}
                  className={`${PRIMARY_PILL_CTA} h-11 flex-1 px-6 text-sm md:flex-initial`}
                >
                  Search Full Network
                </Link>
              </div>
            </div>
          </div>
        </Reveal>

        {/* Featured Portrait Specialist Cards */}
        {filteredFeatured.length > 0 && (
          <div className="mx-auto mt-8 grid max-w-5xl gap-6 md:grid-cols-2">
            {filteredFeatured.map((doc) => (
              <div
                key={doc.id}
                className={`${OCEAN_CARD} flex flex-col justify-between p-6 transition hover:-translate-y-1 hover:border-cyan-400/50 dark:hover:border-cyan-300/35`}
              >
                <div>
                  <div className="flex items-start gap-4">
                    <div className="relative shrink-0">
                      <img
                        src={doc.image}
                        alt={doc.name}
                        width={512}
                        height={512}
                        loading="lazy"
                        decoding="async"
                        className="h-20 w-20 rounded-2xl border border-slate-200 object-cover object-top dark:border-cyan-300/20"
                      />
                      <span
                        title={doc.statusLabel}
                        className={`absolute -bottom-1 -right-1 h-4 w-4 rounded-full border-2 border-white dark:border-[#041d33] ${
                          doc.status === 'available' ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-full border border-cyan-500/25 bg-cyan-50 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#0e7490] dark:border-cyan-300/25 dark:bg-[#073a57]/80 dark:text-[#8ef7ff]">
                          {doc.specialty}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                          {doc.statusLabel}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                          {doc.name}
                        </h3>
                        <IoCheckmarkCircle
                          className="h-4 w-4 shrink-0 text-[#0891b2] dark:text-[#3ce5fa]"
                          title="BMDC Verified Specialist"
                          aria-label="Verified specialist"
                        />
                      </div>
                      <p className="text-xs font-medium text-slate-500 dark:text-[#94abbe]">
                        {doc.credentials} • {doc.experienceYears} yrs exp
                      </p>
                    </div>
                  </div>

                  <div className={`${OCEAN_INNER} mt-5 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs`}>
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                      <IoStar className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      <strong className="font-mono text-slate-950 dark:text-white">{doc.rating.toFixed(1)}</strong>
                      <span className="text-slate-500 dark:text-[#8da7bc]">({doc.reviews} patients)</span>
                    </div>
                    <span className="text-slate-500 dark:text-[#94abbe]">
                      {doc.hospital} • {doc.location}
                    </span>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <Link
                    to={`/app/directory?specialty=${encodeURIComponent(doc.specialty)}`}
                    className={`${GLASS_PILL_CTA} h-10 text-sm`}
                  >
                    View Profile
                  </Link>
                  <Link to="/app/appointments" className={`${PRIMARY_PILL_CTA} h-10 text-sm`}>
                    Book Visit
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Filterable Roster List */}
        {filteredRoster.length > 0 && (
          <div className="mx-auto mt-6 max-w-5xl divide-y divide-slate-200/80 overflow-hidden rounded-[22px] border border-slate-200/90 bg-white/95 shadow-sm backdrop-blur-xl dark:divide-cyan-300/10 dark:border-cyan-300/[0.15] dark:bg-[#041d33]/75">
            {filteredRoster.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-col gap-4 px-5 py-4 transition hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-white/[0.04]"
              >
                <div className="flex items-center gap-3.5">
                  <div className={`${ICON_ORBIT_BADGE} h-11 w-11 shrink-0 font-display text-sm font-bold`}>
                    {doc.initials}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-sm font-bold text-slate-950 dark:text-white">{doc.name}</p>
                      <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:border-cyan-300/20 dark:bg-[#021120]/75 dark:text-[#a5f3fc]">
                        {doc.specialty}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-[#94abbe]">
                      {doc.credentials} • {doc.hospital} ({doc.location})
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                  <span className="font-mono text-xs text-slate-500 dark:text-[#94abbe]">
                    {doc.mode} • {doc.statusLabel}
                  </span>
                  <Link
                    to={`/app/directory?specialty=${encodeURIComponent(doc.specialty)}`}
                    className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-50 px-3.5 py-1.5 text-xs font-semibold text-[#0e7490] transition hover:bg-[#0891b2] hover:text-white dark:border-cyan-300/30 dark:bg-[#073a57]/75 dark:text-[#8ef7ff] dark:hover:border-cyan-200 dark:hover:bg-cyan-400/20 dark:hover:text-white"
                  >
                    Book <IoArrowForwardOutline aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}

        {totalMatches === 0 && (
          <div className={`mx-auto mt-8 max-w-5xl p-8 text-center ${OCEAN_CARD}`}>
            <p className="font-display text-base font-bold text-slate-950 dark:text-white">
              No specialists match those exact filters.
            </p>
            <p className="mt-1 text-sm text-slate-600 dark:text-[#94abbe]">
              Clear your filters or open the full directory of 76+ verified doctors.
            </p>
            <div className="mt-4 flex justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSpecialty('All');
                  setLocation('All');
                }}
                className={`${GLASS_PILL_CTA} h-10 px-5 text-sm`}
              >
                Reset filters
              </button>
              <Link to="/app/directory" className={`${PRIMARY_PILL_CTA} h-10 px-5 text-sm`}>
                Open full directory
              </Link>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ───────────── 6. Unified Lifesaving Command (SOS + Blood Compatibility) ───────────── */

const BLOOD_GROUPS = Object.keys(BLOOD_COMPATIBILITY) as BloodGroup[];

export function LifesavingCommandSection() {
  const [activeStep, setActiveStep] = useState(0);
  const [selectedBlood, setSelectedBlood] = useState<BloodGroup>('O-');

  const currentSos = SOS_STEPS[activeStep]!;
  const bloodProfile = BLOOD_COMPATIBILITY[selectedBlood];

  return (
    <section
      id="lifesaving"
      className="relative scroll-mt-20 overflow-hidden border-t border-rose-200/60 bg-gradient-to-b from-[#fff5f7] via-[#fdf2f4] to-[#f4f9fc] py-14 text-slate-900 sm:py-20 dark:border-cyan-300/15 dark:bg-none dark:bg-[#011124] dark:text-white"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          background:
            'radial-gradient(ellipse 52% 52% at 84% 22%, rgba(244,63,94,0.18), transparent 62%), radial-gradient(ellipse 46% 48% at 14% 82%, rgba(34,211,238,0.14), transparent 62%)',
        }}
      />

      <div className="container relative px-4">
        <Reveal>
          <SectionHeader
            tone="rose"
            eyebrow="Lifesaving Command"
            title="When every second counts,"
            titleAccent="every handoff is ready."
            text="Emergency SOS bypasses routine menus—combining live GPS ambulance dispatch, pre-arrival ER alerts, and instant blood compatibility."
          />
        </Reveal>

        <div className="mt-14 grid items-start gap-8 lg:grid-cols-2">
          {/* Left: Interactive 4-Step Emergency SOS Walkthrough */}
          <Reveal>
            <div className={`${OCEAN_CARD} p-6 sm:p-8`}>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="inline-flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-rose-600 dark:text-rose-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500 dark:bg-rose-400" />
                    Trauma &amp; Dispatch Telemetry
                  </p>
                  <h3 className="mt-1 font-display text-2xl font-bold text-slate-950 dark:text-white">
                    From SOS trigger to ER bay
                  </h3>
                </div>
                <Link to="/app/emergency" className={`${URGENT_PILL_CTA} h-9 px-4 text-xs`}>
                  Open SOS <IoArrowForwardOutline aria-hidden="true" />
                </Link>
              </div>

              {/* 4-Stage Visual Progress Track */}
              <div className="mt-5 grid grid-cols-4 gap-2" aria-hidden="true">
                {SOS_STEPS.map((st, idx) => (
                  <div
                    key={st.step}
                    className={`h-1.5 rounded-full transition-all duration-300 ${
                      idx <= activeStep
                        ? 'bg-gradient-to-r from-[#ff5c77] to-[#e11d48] shadow-[0_0_10px_rgba(244,63,94,0.35)] dark:shadow-[0_0_10px_rgba(244,63,94,0.5)]'
                        : 'bg-slate-200 dark:bg-white/10'
                    }`}
                  />
                ))}
              </div>

              <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                {SOS_STEPS.map((st, idx) => {
                  const Icon = st.icon;
                  const on = idx === activeStep;
                  return (
                    <button
                      key={st.step}
                      type="button"
                      onClick={() => setActiveStep(idx)}
                      className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition ${
                        on
                          ? 'border-rose-400 bg-rose-50/90 shadow-sm dark:border-rose-400/60 dark:bg-rose-500/15 dark:shadow-[0_0_24px_rgba(225,29,72,0.22)]'
                          : 'border-slate-200 bg-slate-50/80 hover:border-rose-300 hover:bg-rose-50/40 dark:border-cyan-300/15 dark:bg-[#021120]/65 dark:hover:border-rose-300/35 dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          on
                            ? 'bg-rose-600 text-white shadow-sm dark:bg-rose-500 dark:shadow-[0_0_16px_rgba(244,63,94,0.5)]'
                            : 'border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-400/25 dark:bg-rose-500/10 dark:text-rose-300'
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] font-bold text-rose-600 dark:text-rose-300">
                          STEP {st.step}
                        </p>
                        <p className="mt-0.5 font-display text-sm font-bold text-slate-950 dark:text-white">
                          {st.title}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-5 rounded-2xl border border-rose-200/90 bg-rose-50/60 p-5 dark:border-rose-400/25 dark:bg-[#021120]/90">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
                    Stage {currentSos.step}: {currentSos.title}
                  </span>
                  <span className="rounded-full border border-rose-300 bg-rose-100 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/20 dark:text-rose-200">
                    {currentSos.telemetryTag}
                  </span>
                </div>
                <p className="mt-2.5 text-sm leading-6 text-slate-700 dark:text-[#c5d7e7]">
                  {currentSos.detail}
                </p>
              </div>

              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-5 text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-100">
                <IoWarningOutline className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                <span>
                  MedSphere SOS accelerates ambulance dispatch and hospital handoff; always call
                  local emergency services immediately in a life-threatening crisis.
                </span>
              </div>
            </div>
          </Reveal>

          {/* Right: Interactive ABO/Rh Blood Group Compatibility Hub */}
          <Reveal delay={110}>
            <div className={`${OCEAN_CARD} p-6 sm:p-8`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-rose-600 dark:text-rose-300">
                    Blood &amp; Organ Coordination
                  </p>
                  <h3 className="mt-1 font-display text-2xl font-bold text-slate-950 dark:text-white">
                    Blood Compatibility Matrix
                  </h3>
                </div>
                <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 font-mono text-[10px] font-semibold text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/15 dark:text-rose-200">
                  {bloodProfile.priority}
                </span>
              </div>

              <p className="mt-2 text-xs text-slate-600 dark:text-[#9fb5c8]">
                Select any blood group to verify exact red-cell donor and recipient compatibility:
              </p>

              <div className="mt-5 grid grid-cols-4 gap-2">
                {BLOOD_GROUPS.map((group) => {
                  const selected = group === selectedBlood;
                  return (
                    <button
                      key={group}
                      type="button"
                      onClick={() => setSelectedBlood(group)}
                      aria-pressed={selected}
                      className={`rounded-xl border py-2.5 font-mono text-sm font-bold transition ${
                        selected
                          ? 'border-rose-500 bg-gradient-to-r from-[#ff5c77] to-[#e11d48] text-white shadow-md dark:border-rose-400 dark:shadow-[0_0_22px_rgba(244,63,94,0.45)]'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-rose-300 hover:bg-rose-50/60 dark:border-cyan-300/15 dark:bg-[#021120]/70 dark:text-slate-200 dark:hover:border-rose-400/45 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {group}
                    </button>
                  );
                })}
              </div>

              <div className={`${OCEAN_INNER} mt-5 space-y-4 p-5`}>
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    {bloodProfile.group} Can Donate Red Cells To
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {bloodProfile.donateTo.map((g) => (
                      <span
                        key={g}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-xs font-bold text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-200"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#0891b2] dark:text-[#5ce7fa]">
                    {bloodProfile.group} Can Safely Receive From
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {bloodProfile.receiveFrom.map((g) => (
                      <span
                        key={g}
                        className="rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 font-mono text-xs font-bold text-[#0e7490] dark:border-cyan-300/30 dark:bg-cyan-500/15 dark:text-[#a5f3fc]"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                </div>

                <p className="border-t border-slate-200 pt-3 text-xs leading-5 text-slate-600 dark:border-cyan-300/15 dark:text-[#9fb5c8]">
                  {bloodProfile.note}
                </p>
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                <Link to="/app/blood-network" className={`${URGENT_PILL_CTA} h-11 px-6 text-sm`}>
                  Join Blood Network <IoArrowForwardOutline aria-hidden="true" />
                </Link>
                <Link to="/app/organ-registry" className={`${GLASS_PILL_CTA} h-11 px-6 text-sm`}>
                  Organ Registry
                </Link>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ───────────── 7. Interactive AI Navigator & Clinical Governance ───────────── */

export function AiAndTrustSection() {
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const scenario = AI_SCENARIOS[scenarioIdx]!;

  return (
    <>
      <section
        id="intelligence"
        className="relative scroll-mt-20 border-t border-slate-200/70 bg-[#f4f9fc] py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#011327]"
      >
        <div aria-hidden="true" className="ocean-grid pointer-events-none absolute inset-0 opacity-45" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden dark:block"
          style={{
            background:
              'radial-gradient(ellipse 48% 54% at 70% 50%, rgba(56, 232, 255, 0.12), transparent 68%)',
          }}
        />
        <div className="container relative px-4">
          <div className={`${OCEAN_CARD} grid items-center gap-10 p-6 sm:p-10 lg:grid-cols-12`}>
            <div className="lg:col-span-5">
              <EyebrowPill label="Care Navigator AI" />
              <h2 className="mt-4 font-display text-3xl font-extrabold leading-[1.12] tracking-[-0.028em] text-[#081b33] sm:text-4xl dark:text-white">
                Guidance that prepares patients{' '}
                <span className="inline-block bg-gradient-to-r from-[#0891b2] via-[#2563eb] to-[#db2777] bg-clip-text text-transparent dark:from-[#5ce7fa] dark:via-[#c7c6f5] dark:to-[#f4b3d8]">
                  without replacing doctors.
                </span>
              </h2>
              <p className="mt-4 text-sm leading-6 text-slate-600 sm:text-base dark:text-[#9fb5c8]">
                Select a care scenario to see how MedSphere AI organizes symptoms, flags emergency
                warning signs, and connects you to the right specialist or hospital desk.
              </p>

              <div className="mt-6 space-y-2.5">
                {AI_SCENARIOS.map((item, idx) => {
                  const active = idx === scenarioIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setScenarioIdx(idx)}
                      className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition ${
                        active
                          ? 'border-cyan-500/50 bg-cyan-50/90 text-[#081b33] shadow-sm dark:border-cyan-300/50 dark:bg-[#083852]/85 dark:text-white dark:shadow-[0_0_24px_rgba(34,211,238,0.2)]'
                          : 'border-slate-200 bg-slate-50/80 text-slate-600 hover:border-cyan-400/50 hover:text-slate-950 dark:border-cyan-300/15 dark:bg-[#021120]/65 dark:text-[#9fb5c8] dark:hover:border-cyan-300/35 dark:hover:text-white'
                      }`}
                    >
                      <span>{item.label}</span>
                      <IoArrowForwardOutline
                        className={`h-4 w-4 shrink-0 ${active ? 'text-[#0891b2] dark:text-[#4ae8f5]' : 'text-slate-400 dark:text-[#6f89a0]'}`}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="rounded-2xl border border-slate-200/90 bg-slate-50/95 p-5 shadow-lg sm:p-7 dark:border-cyan-300/20 dark:bg-[#021120]/95 dark:shadow-2xl">
                <div className="flex items-center gap-3 border-b border-slate-200 pb-4 dark:border-cyan-300/15">
                  <div className={`${ICON_ORBIT_BADGE} h-10 w-10`}>
                    <IoSparklesOutline className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="font-display text-sm font-bold text-slate-950 dark:text-white">
                      MedSphere Care Navigator
                    </p>
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500 dark:text-[#8da7bc]">
                      Clinical Safety Active
                    </p>
                  </div>
                  <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                    Guardrails On
                  </span>
                </div>

                <div className="mt-5 space-y-4">
                  <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-sm border border-cyan-500/20 bg-cyan-50/90 px-4 py-3 text-sm leading-6 text-slate-800 dark:border-cyan-300/15 dark:bg-[#072a44]/80 dark:text-slate-100">
                    {scenario.userPrompt}
                  </div>
                  <div className="rounded-2xl rounded-bl-sm border border-slate-200 bg-white p-4 shadow-sm sm:p-5 dark:border-cyan-300/25 dark:bg-[#041b30]/90">
                    <p className="text-sm leading-6 text-slate-700 dark:text-[#d5e3ef]">{scenario.assistantReply}</p>
                    <p className="mt-3 font-mono text-[11px] font-medium text-[#0891b2] dark:text-[#4ae8f5]">
                      {scenario.safetyBoundary}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-cyan-300/15">
                      <div className="flex flex-wrap gap-1.5">
                        {scenario.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[10px] text-slate-600 dark:border-cyan-300/20 dark:bg-[#021120]/70 dark:text-[#b7cbdc]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                      <Link
                        to={scenario.recommendedPathway.to}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#0891b2] transition hover:text-[#0e7490] dark:text-[#5eead4] dark:hover:text-[#a5f3fc]"
                      >
                        {scenario.recommendedPathway.label}{' '}
                        <IoArrowForwardOutline aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2.5 font-mono text-[10.5px] text-slate-500 dark:border-cyan-300/15 dark:bg-[#04192c]/70 dark:text-[#8da7bc]">
                  <span>Non-diagnostic visit preparation • Instant red-flag SOS escalation</span>
                  <span className="hidden text-[#0891b2] sm:inline dark:text-[#4ae8f5]">24/7 Ready</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Clinical Trust & Security */}
      <section
        id="trust"
        className="scroll-mt-20 border-t border-slate-200/70 bg-white py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#01172d]"
      >
        <div className="container px-4">
          <Reveal>
            <SectionHeader
              eyebrow="Privacy & Safety"
              title="Medical privacy & safety,"
              titleAccent="enforced at every step."
              text="Strict clinical permissions, encrypted medical records, clinician-led AI boundaries, and dedicated emergency routing protect every patient."
            />
          </Reveal>

          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {TRUST_PILLARS.map((item, idx) => {
              const Icon = item.icon;
              return (
                <Reveal key={item.title} delay={idx * 75}>
                  <div className={`${OCEAN_CARD} flex h-full flex-col p-6 transition hover:-translate-y-1 hover:border-cyan-400/50 dark:hover:border-cyan-300/35`}>
                    <div className="flex items-center justify-between">
                      <span className={`${ICON_ORBIT_BADGE} h-10 w-10`}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-400 dark:text-[#67e8f9]/70">
                        {item.num}
                      </span>
                    </div>
                    <h3 className="mt-5 font-display text-lg font-bold text-slate-950 dark:text-white">{item.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-[#9fb5c8]">{item.text}</p>
                  </div>
                </Reveal>
              );
            })}
          </div>

          <Reveal delay={120}>
            <div className={`${OCEAN_CARD} mt-8 flex flex-col gap-4 p-5 sm:flex-row sm:items-center`}>
              <div className={`${ICON_ORBIT_BADGE} h-11 w-11 shrink-0`}>
                <IoLockClosedOutline className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-display text-sm font-bold text-slate-950 dark:text-white">
                  Your medical history stays private and strictly consent-controlled.
                </p>
                <p className="mt-0.5 text-xs leading-5 text-slate-600 dark:text-[#94abbe]">
                  Every consultation, lab report, and emergency handoff is encrypted and restricted
                  to verified care participants.
                </p>
              </div>
              <Link to="/register" className={`${PRIMARY_PILL_CTA} h-10 shrink-0 px-5 text-sm`}>
                Create Health ID <IoArrowForwardOutline aria-hidden="true" />
              </Link>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}

/* ───────────── 8. Accessible Role Workspaces Tabs ───────────── */

export function RolesSection() {
  const [selectedId, setSelectedId] = useState(WORKSPACE_ROLES[0]!.id);
  const tabBaseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeRole = WORKSPACE_ROLES.find((r) => r.id === selectedId) ?? WORKSPACE_ROLES[0]!;
  const ActiveIcon = activeRole.icon;

  const selectByIndex = (idx: number) => {
    const next = WORKSPACE_ROLES[(idx + WORKSPACE_ROLES.length) % WORKSPACE_ROLES.length]!;
    setSelectedId(next.id);
    const btn = tabRefs.current[(idx + WORKSPACE_ROLES.length) % WORKSPACE_ROLES.length];
    btn?.focus();
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectByIndex(idx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectByIndex(idx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      selectByIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      selectByIndex(WORKSPACE_ROLES.length - 1);
    }
  };

  return (
    <section
      id="network"
      className="scroll-mt-20 border-t border-slate-200/70 bg-[#f4f9fc] py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#011327]"
    >
      <div className="container px-4">
        <Reveal>
          <SectionHeader
            eyebrow="Care Ecosystem"
            title="Built for patients."
            titleAccent="Engineered for clinical teams."
            text="Explore how citizens, doctors, hospitals, diagnostic labs, and public-health coordinators work inside one connected system."
          />
        </Reveal>

        <div className="mx-auto mt-12 max-w-5xl">
          {/* Single non-wrapping scrollable tablist per accessibility guidance */}
          <div
            role="tablist"
            aria-label="Healthcare network workspaces"
            className="flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-slate-200 [mask-image:linear-gradient(to_right,black_90%,transparent)] [scrollbar-width:none] sm:[mask-image:none] dark:border-cyan-300/15 [&::-webkit-scrollbar]:hidden"
          >
            {WORKSPACE_ROLES.map((role, idx) => {
              const Icon = role.icon;
              const selected = role.id === selectedId;
              return (
                <button
                  key={role.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`${tabBaseId}-tab-${role.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setSelectedId(role.id)}
                  onKeyDown={(e) => onTabKeyDown(e, idx)}
                  className={`relative flex shrink-0 items-center gap-2 whitespace-nowrap border-b-[3px] px-3.5 py-3 text-xs font-semibold transition sm:px-5 sm:py-3.5 sm:text-sm ${
                    selected
                      ? 'border-[#0891b2] text-[#081b33] dark:border-[#38e8ff] dark:text-white'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-[#8da7bc] dark:hover:text-white'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${selected ? 'text-[#0891b2] dark:text-[#4ae8f5]' : 'text-slate-400 dark:text-[#8da7bc]'}`}
                    aria-hidden="true"
                  />
                  <span>{role.label}</span>
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-${activeRole.id}`}
            tabIndex={0}
            className="mt-6"
          >
            <div className={`${OCEAN_CARD} grid overflow-hidden lg:grid-cols-12`}>
              <div className="p-8 sm:p-10 lg:col-span-6">
                <div className={`${ICON_ORBIT_BADGE} h-12 w-12`}>
                  <ActiveIcon className="h-6 w-6" aria-hidden="true" />
                </div>
                <h3 className="mt-5 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
                  {activeRole.headline}
                </h3>
                <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-[#9fb5c8]">{activeRole.summary}</p>
                <div className="mt-7">
                  <Link to={activeRole.to} className={`${PRIMARY_PILL_CTA} h-12 px-7 text-[15px]`}>
                    {activeRole.cta} <IoArrowForwardOutline aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <ul className="grid content-center gap-3 border-t border-slate-200 bg-slate-50/75 p-8 sm:p-10 lg:col-span-6 lg:border-l lg:border-t-0 dark:border-cyan-300/15 dark:bg-[#021120]/60">
                {activeRole.capabilities.map((cap) => (
                  <li
                    key={cap}
                    className="flex items-start gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 text-sm font-medium text-slate-700 shadow-sm dark:border-cyan-300/15 dark:bg-[#041d33]/80 dark:text-[#d4e2ee]"
                  >
                    <IoCheckmarkCircle
                      className="mt-0.5 h-5 w-5 shrink-0 text-[#0891b2] dark:text-[#3ce5fa]"
                      aria-hidden="true"
                    />
                    <span>{cap}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────────── 9. Accessible Native <details> FAQ ───────────── */

export function FaqSection() {
  return (
    <section
      id="faq"
      className="scroll-mt-20 border-t border-slate-200/70 bg-white py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#01172d]"
    >
      <div className="container grid gap-12 px-4 lg:grid-cols-12">
        <Reveal className="lg:col-span-5">
          <SectionHeader
            align="left"
            eyebrow="Frequent Questions"
            title="Questions patients & hospitals"
            titleAccent="ask most."
            text="Clear answers on Health ID privacy, clinical AI boundaries, offline emergency access, and provider onboarding."
          />
        </Reveal>

        <div className="space-y-3 lg:col-span-7">
          {FAQ_ITEMS.map((item, idx) => (
            <details
              key={item.q}
              open={idx === 0}
              className="med-faq group rounded-2xl border border-slate-200/90 bg-slate-50/80 backdrop-blur-md transition open:border-cyan-500/40 open:bg-white open:shadow-md dark:border-cyan-300/[0.15] dark:bg-[#042139]/65 dark:open:border-cyan-300/40 dark:open:bg-[#052944]/85 dark:open:shadow-[0_14px_34px_rgba(0,0,0,0.35)]"
            >
              <summary className="flex cursor-pointer items-center gap-3 p-5 font-display text-base font-bold text-slate-950 select-none dark:text-white">
                <IoChevronDownOutline
                  className="h-4 w-4 shrink-0 -rotate-90 text-[#0891b2] transition-transform duration-200 group-open:rotate-0 dark:text-[#4ae8f5]"
                  aria-hidden="true"
                />
                <span>{item.q}</span>
              </summary>
              <div className="px-5 pb-5 pl-12 text-sm leading-7 text-slate-600 dark:text-[#b3c7d8]">
                {item.a}
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────────── 10. Urgent Banner & Final CTA ───────────── */

export function UrgentBannerAndCta() {
  return (
    <section className="border-t border-slate-200/70 bg-[#f4f9fc] py-14 sm:py-20 dark:border-cyan-300/10 dark:bg-[#011327]">
      <div className="container space-y-8 px-4">
        {/* Horizontal Urgent Assistance Strip */}
        <Reveal>
          <div className="flex flex-col gap-6 rounded-[24px] border border-rose-200 bg-gradient-to-r from-rose-50/90 via-white to-cyan-50/60 p-6 shadow-md backdrop-blur-xl sm:p-8 lg:flex-row lg:items-center lg:justify-between dark:border-rose-400/25 dark:from-[#180d1e]/85 dark:via-[#071a2f]/85 dark:to-[#041d33]/85 dark:shadow-[0_18px_46px_rgba(0,0,0,0.42)]">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-rose-200 bg-rose-100 text-rose-600 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-300 dark:shadow-[0_0_20px_rgba(244,63,94,0.32)]">
                <IoTimeOutline className="h-6 w-6" aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                  Facing a Medical Emergency?
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-[#b3c7d8]">
                  Trigger Emergency SOS for immediate ambulance routing or check live ICU &amp;
                  hospital bed availability right now.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link to="/app/emergency" className={`${URGENT_PILL_CTA} h-12 px-6 text-sm`}>
                <IoPulseOutline aria-hidden="true" /> Open Emergency SOS
              </Link>
              <Link to="/app/bed-booking" className={`${GLASS_PILL_CTA} h-12 px-6 text-sm`}>
                <IoBedOutline aria-hidden="true" /> Check Bed Capacity
              </Link>
            </div>
          </div>
        </Reveal>

        {/* Final Dual-Theme Flagship CTA */}
        <Reveal delay={80}>
          <div className="ocean-specular relative overflow-hidden rounded-[2rem] border border-cyan-500/20 bg-gradient-to-br from-[#e7f5fc] via-[#f4fafe] to-[#eef4ff] px-6 py-14 text-center text-slate-900 shadow-xl sm:px-12 sm:py-20 dark:border-cyan-300/20 dark:bg-none dark:bg-[#02152a] dark:text-white dark:shadow-2xl">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hidden dark:block"
              style={{
                background:
                  'radial-gradient(circle at 20% 20%, rgba(34,211,238,0.18), transparent 48%), radial-gradient(circle at 82% 82%, rgba(244,63,94,0.14), transparent 48%)',
              }}
            />

            {/* Sweeping Horizon Glow Echoing the Hero */}
            <svg
              aria-hidden="true"
              viewBox="0 0 1200 220"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-32 w-full opacity-75 dark:opacity-80"
            >
              <defs>
                <linearGradient id="cta-horizon" x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stopColor="#0891b2" stopOpacity="0" />
                  <stop offset="30%" stopColor="#06b6d4" stopOpacity="0.55" />
                  <stop offset="50%" stopColor="#67e8f9" stopOpacity="0.9" />
                  <stop offset="70%" stopColor="#06b6d4" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#0891b2" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M 0 190 Q 600 95 1200 190"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="12"
                strokeOpacity="0.14"
              />
              <path
                d="M 0 190 Q 600 95 1200 190"
                fill="none"
                stroke="url(#cta-horizon)"
                strokeWidth="1.8"
              />
            </svg>

            <div className="relative mx-auto max-w-3xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] bg-gradient-to-br from-[#3ad0f9] via-[#1c8fe9] to-[#1755d6] shadow-[0_8px_22px_rgba(14,116,144,0.3)] ring-1 ring-white/25 dark:shadow-[0_0_26px_rgba(34,211,238,0.45)]">
                <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                  <rect x="9.6" y="4" width="4.8" height="16" rx="1.4" fill="#ffffff" />
                  <rect x="4" y="9.6" width="16" height="4.8" rx="1.4" fill="#ffffff" />
                </svg>
              </div>
              <h2 className="mt-6 font-display text-3xl font-extrabold tracking-[-0.03em] text-[#081b33] sm:text-5xl dark:text-white">
                Every second. Every specialist.{' '}
                <span className="inline-block bg-gradient-to-r from-[#0891b2] via-[#2563eb] to-[#db2777] bg-clip-text text-transparent dark:from-[#5ce7fa] dark:via-[#c7c6f5] dark:to-[#f4b3d8]">
                  One Health ID.
                </span>
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base dark:text-[#b3c7d8]">
                Create your MedSphere Health ID to unlock verified doctors, live hospital bed
                capacity, portable medical records, blood support, and 24/7 emergency response.
              </p>
              <div className="mt-8 flex flex-col justify-center gap-3.5 sm:flex-row">
                <Link to="/register" className={`${PRIMARY_PILL_CTA} h-12 px-7 text-[15px]`}>
                  Create Health ID <IoArrowForwardOutline aria-hidden="true" />
                </Link>
                <Link to="/login" className={`${GLASS_PILL_CTA} h-12 px-7 text-[15px]`}>
                  Sign in to Portal
                </Link>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
