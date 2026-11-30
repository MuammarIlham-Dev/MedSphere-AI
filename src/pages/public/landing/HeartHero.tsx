import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IoArrowForwardOutline,
  IoCloseOutline,
  IoPeople,
  IoPlay,
  IoPulseOutline,
  IoShieldCheckmark,
} from 'react-icons/io5';

interface FeatureDockItem {
  title: string;
  subtitle: string;
  to: string;
  isAnchor?: boolean;
  icon: 'care' | 'access' | 'sos' | 'network';
}

const FEATURE_DOCK_ITEMS: FeatureDockItem[] = [
  {
    title: 'Expert Care',
    subtitle: 'From top specialists',
    to: '#doctors',
    isAnchor: true,
    icon: 'care',
  },
  {
    title: 'Real-Time Access',
    subtitle: 'Beds, doctors & more',
    to: '/app/bed-booking',
    icon: 'access',
  },
  {
    title: 'Emergency SOS',
    subtitle: 'Instant help, anytime',
    to: '/app/emergency',
    icon: 'sos',
  },
  {
    title: 'Integrated Network',
    subtitle: 'Hospitals & care centers',
    to: '#departments',
    isAnchor: true,
    icon: 'network',
  },
];

function DockIcon({ kind }: { kind: FeatureDockItem['icon'] }) {
  const cls =
    'h-[24px] w-[24px] xl:h-[26px] xl:w-[26px] shrink-0 text-[#0891b2] dark:text-[#3ee9fc] dark:[filter:drop-shadow(0_0_8px_rgba(56,232,255,0.45))]';

  if (kind === 'care') {
    return (
      <svg viewBox="0 0 28 28" className={cls} fill="currentColor" aria-hidden="true">
        <path d="M14 24.2s-8.6-5.5-11.2-10.3C.6 9.9 2.6 5.1 7.2 4.6c2.6-.3 5.1 1.1 6.8 3.3 1.7-2.2 4.2-3.6 6.8-3.3 4.6.5 6.6 5.3 4.4 9.3C22.6 18.7 14 24.2 14 24.2z" />
      </svg>
    );
  }

  if (kind === 'access') {
    return (
      <svg viewBox="0 0 28 28" className={cls} fill="none" aria-hidden="true">
        <rect
          x="3.2"
          y="5.2"
          width="17.5"
          height="16.2"
          rx="2.6"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M7.5 2.8v4.2M16.4 2.8v4.2M3.2 10.2h17.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="8" cy="14" r="1.1" fill="currentColor" />
        <circle cx="12" cy="14" r="1.1" fill="currentColor" />
        <circle cx="8" cy="17.8" r="1.1" fill="currentColor" />
        <circle
          cx="20.4"
          cy="19.6"
          r="5"
          className="fill-[#eef7fc] dark:fill-[#04233b]"
          stroke="currentColor"
          strokeWidth="1.9"
        />
        <path
          d="M20.4 17.2v2.6l1.7 1.1"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (kind === 'sos') {
    return (
      <svg viewBox="0 0 28 28" className={cls} fill="none" aria-hidden="true">
        <path
          d="M3 8.5A2.5 2.5 0 0 1 5.5 6h10.2A2.3 2.3 0 0 1 18 8.3V19H3V8.5z"
          fill="currentColor"
        />
        <path
          d="M18 10.2h4.2c1 0 1.9.6 2.3 1.5l1.3 2.8c.1.3.2.7.2 1.1V19h-8v-8.8z"
          fill="currentColor"
          opacity="0.92"
        />
        <path
          d="M10.5 9.6v5.2M7.9 12.2h5.2"
          className="stroke-[#eef7fc] dark:stroke-[#04233b]"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M19.8 11.8h2.6l.9 2.2h-3.5v-2.2z"
          className="fill-[#eef7fc] dark:fill-[#04233b]"
        />
        <circle
          cx="8.2"
          cy="20.2"
          r="2.6"
          fill="currentColor"
          className="stroke-[#eef7fc] dark:stroke-[#04233b]"
          strokeWidth="1.5"
        />
        <circle
          cx="21.4"
          cy="20.2"
          r="2.6"
          fill="currentColor"
          className="stroke-[#eef7fc] dark:stroke-[#04233b]"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 28 28" className={cls} fill="none" aria-hidden="true">
      <path
        d="M14 5.5v17M6.2 9.5l15.6 9M21.8 9.5l-15.6 9"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="14" cy="14" r="3.4" fill="currentColor" />
      <circle cx="14" cy="4.2" r="2.5" fill="currentColor" />
      <circle cx="14" cy="23.8" r="2.5" fill="currentColor" />
      <circle cx="5.2" cy="8.9" r="2.5" fill="currentColor" />
      <circle cx="22.8" cy="8.9" r="2.5" fill="currentColor" />
      <circle cx="5.2" cy="19.1" r="2.5" fill="currentColor" />
      <circle cx="22.8" cy="19.1" r="2.5" fill="currentColor" />
    </svg>
  );
}

function HospitalSvgIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3h11A1.5 1.5 0 0 1 19 4.5V21H5V4.5z" />
      <path d="M2 10.5A1.5 1.5 0 0 1 3.5 9H5v12H2V10.5zm17-1.5h1.5A1.5 1.5 0 0 1 22 10.5V21h-3V9z" opacity="0.82" />
      <path
        d="M12 6.2v4.6M9.7 8.5h4.6"
        className="stroke-[#eef7fc] dark:stroke-[#04223a]"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <rect x="8.2" y="13.2" width="2.3" height="2.3" rx="0.4" className="fill-[#eef7fc] dark:fill-[#04223a]" />
      <rect x="13.5" y="13.2" width="2.3" height="2.3" rx="0.4" className="fill-[#eef7fc] dark:fill-[#04223a]" />
      <rect x="10.7" y="17.2" width="2.6" height="3.8" rx="0.4" className="fill-[#eef7fc] dark:fill-[#04223a]" />
    </svg>
  );
}

export function HeartHero() {
  const [demoOpen, setDemoOpen] = useState(false);

  useEffect(() => {
    if (!demoOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDemoOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [demoOpen]);

  const handleScrollExplore = () => {
    const about = document.getElementById('about');
    if (about) {
      about.scrollIntoView({ behavior: 'smooth' });
    } else {
      window.scrollBy({ top: window.innerHeight * 0.9, behavior: 'smooth' });
    }
  };

  return (
    <section
      aria-label="MedSphere AI connected healthcare hero"
      className="relative isolate flex min-h-screen w-full flex-col overflow-hidden bg-[#eef7fc] pt-[66px] text-slate-900 dark:bg-[#011327] dark:text-white lg:h-screen lg:min-h-[640px] lg:max-h-[860px]"
    >
      {/* Light Mode Studio Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-20 dark:hidden"
        style={{
          background: [
            'radial-gradient(ellipse 52% 62% at 74% 46%, rgba(14, 165, 233, 0.16), transparent 68%)',
            'radial-gradient(ellipse 46% 54% at 16% 92%, rgba(6, 182, 212, 0.14), transparent 72%)',
            'linear-gradient(155deg, #f7fbff 0%, #edf6fc 48%, #e2f0fa 84%, #d7ecfa 100%)',
          ].join(', '),
        }}
      />

      {/* Dark Mode Deep Bioluminescent Navy Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-20 hidden dark:block"
        style={{
          background: [
            'radial-gradient(ellipse 52% 60% at 72% 45%, rgba(14, 148, 198, 0.28), transparent 68%)',
            'radial-gradient(ellipse 46% 42% at 92% 74%, rgba(34, 211, 238, 0.22), transparent 65%)',
            'radial-gradient(ellipse 42% 48% at 12% 96%, rgba(8, 92, 138, 0.26), transparent 72%)',
            'linear-gradient(155deg, #011022 0%, #01162c 48%, #012039 84%, #022a46 100%)',
          ].join(', '),
        }}
      />

      {/* Right Photographic Stage + Layered Cyan Orbits + 4 Floating Cards (Desktop Backdrop-Integrated) */}
      <div className="relative mx-auto mt-2 flex h-[380px] w-full max-w-[680px] items-end justify-end overflow-hidden sm:h-[440px] lg:pointer-events-none lg:absolute lg:bottom-[54px] lg:right-0 lg:top-[10px] lg:mt-0 lg:h-auto lg:w-[58%] lg:max-w-none lg:overflow-visible xl:w-[61%] 2xl:w-[64%]">
        {/* Back Giant Cyan Orbital Halo Ring behind doctors */}
        <svg
          aria-hidden="true"
          viewBox="0 0 980 700"
          className="pointer-events-none absolute inset-0 z-[1] h-full w-full overflow-visible"
        >
          <defs>
            <radialGradient id="doctor-corridor-glow" cx="62%" cy="48%" r="48%">
              <stop offset="0%" stopColor="#38e8ff" stopOpacity="0.32" />
              <stop offset="55%" stopColor="#0891b2" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#011327" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="halo-ring-dark" x1="15%" y1="10%" x2="85%" y2="90%">
              <stop offset="0%" stopColor="#38e8ff" stopOpacity="0.08" />
              <stop offset="35%" stopColor="#7ff6ff" stopOpacity="0.44" />
              <stop offset="68%" stopColor="#38e8ff" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.08" />
            </linearGradient>
            <linearGradient id="halo-ring-light" x1="15%" y1="10%" x2="85%" y2="90%">
              <stop offset="0%" stopColor="#0891b2" stopOpacity="0.08" />
              <stop offset="38%" stopColor="#06b6d4" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0.08" />
            </linearGradient>
            <filter id="back-ring-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="5" />
            </filter>
          </defs>

          <circle cx="600" cy="365" r="340" className="hidden dark:block" fill="url(#doctor-corridor-glow)" />

          {/* Wide circular orbital halo framing the 5-doctor team */}
          <circle
            cx="612"
            cy="412"
            r="328"
            fill="none"
            className="hidden dark:block"
            stroke="#22d3ee"
            strokeOpacity="0.16"
            strokeWidth="8"
            filter="url(#back-ring-glow)"
          />
          <circle
            cx="612"
            cy="412"
            r="328"
            fill="none"
            className="hidden dark:block"
            stroke="url(#halo-ring-dark)"
            strokeWidth="1.35"
          />
          <circle
            cx="612"
            cy="412"
            r="328"
            fill="none"
            className="dark:hidden"
            stroke="url(#halo-ring-light)"
            strokeWidth="1.35"
          />
          <circle
            cx="612"
            cy="412"
            r="272"
            fill="none"
            className="stroke-cyan-600/12 dark:stroke-cyan-300/[0.12]"
            strokeWidth="1"
          />
        </svg>

        {/* Clean Photorealistic 5-Doctor Team Image (Un-cropped right fit + wide feathered mask) */}
        <div
          className="pointer-events-none relative z-[2] flex h-full w-full items-end justify-end"
          style={{
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.3) 14%, rgba(0,0,0,0.82) 26%, black 38%, black 100%)',
            maskImage:
              'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.3) 14%, rgba(0,0,0,0.82) 26%, black 38%, black 100%)',
          }}
        >
          <img
            src="/images/landing/hero-doctors-team.webp"
            alt="MedSphere AI clinical team of doctors and specialists"
            width={1240}
            height={768}
            fetchPriority="high"
            decoding="sync"
            className="h-full w-full select-none object-contain object-right-bottom lg:h-full lg:w-auto lg:max-w-full"
          />
          {/* Seamless dark/light top & bottom atmospheric fade so doctors sit organically in the scene */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-[#eef7fc]/80 to-transparent dark:from-[#011124]/60 dark:to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#eef7fc] via-[#eef7fc]/75 to-transparent dark:from-[#011b33] dark:via-[#011e38]/75 dark:to-transparent"
          />
        </div>

        {/* Front Glowing Cyan Orbital Energy Ring Sweeping Across Doctors' Forearms */}
        <svg
          aria-hidden="true"
          viewBox="0 0 980 700"
          className="pointer-events-none absolute inset-0 z-[3] h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id="front-sweep-dark" x1="8%" y1="52%" x2="98%" y2="46%">
              <stop offset="0%" stopColor="#38e8ff" stopOpacity="0.18" />
              <stop offset="16%" stopColor="#94f9ff" stopOpacity="0.96" />
              <stop offset="54%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="86%" stopColor="#72f3ff" stopOpacity="0.94" />
              <stop offset="100%" stopColor="#38e8ff" stopOpacity="0.32" />
            </linearGradient>
            <linearGradient id="front-sweep-light" x1="8%" y1="52%" x2="98%" y2="46%">
              <stop offset="0%" stopColor="#0891b2" stopOpacity="0.16" />
              <stop offset="20%" stopColor="#06b6d4" stopOpacity="0.72" />
              <stop offset="52%" stopColor="#67e8f9" stopOpacity="0.88" />
              <stop offset="84%" stopColor="#0891b2" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0.2" />
            </linearGradient>
            <radialGradient id="ring-orb-bloom" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="24%" stopColor="#b0fbff" stopOpacity="0.92" />
              <stop offset="58%" stopColor="#22d3ee" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
            </radialGradient>
            <filter id="sweep-bloom-soft" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="18" />
            </filter>
            <filter id="sweep-bloom-mid" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="6.5" />
            </filter>
          </defs>

          {/* Dark Mode Sweeping Foreground Cyan Energy Ring across forearms */}
          <g className="hidden dark:block">
            <path
              d="M 180 392 C 118 472, 295 548, 595 528 C 835 510, 955 460, 986 368"
              fill="none"
              stroke="#06b6d4"
              strokeWidth="32"
              strokeOpacity="0.3"
              filter="url(#sweep-bloom-soft)"
            />
            <path
              d="M 180 392 C 118 472, 295 548, 595 528 C 835 510, 955 460, 986 368"
              fill="none"
              stroke="#56ecff"
              strokeWidth="9"
              strokeOpacity="0.65"
              filter="url(#sweep-bloom-mid)"
            />
            <path
              d="M 180 392 C 118 472, 295 548, 595 528 C 835 510, 955 460, 986 368"
              fill="none"
              stroke="url(#front-sweep-dark)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            {/* Single bright radial luminous orb sitting directly ON the left arc curve */}
            <g style={{ transformOrigin: '168px 442px', animation: 'node-twinkle 4.5s ease-in-out infinite' }}>
              <circle cx="168" cy="442" r="18" fill="url(#ring-orb-bloom)" />
            </g>
          </g>

          {/* Light Mode Sweeping Foreground Cyan Arc */}
          <g className="dark:hidden">
            <path
              d="M 180 392 C 118 472, 295 548, 595 528 C 835 510, 955 460, 986 368"
              fill="none"
              stroke="#22d3ee"
              strokeWidth="12"
              strokeOpacity="0.14"
            />
            <path
              d="M 180 392 C 118 472, 295 548, 595 528 C 835 510, 955 460, 986 368"
              fill="none"
              stroke="url(#front-sweep-light)"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </g>
        </svg>

        {/* 4 Floating Glassmorphic Feature Pills Positioned Around the Doctors */}
        {/* 1. Top-Left: Seamless Collaboration */}
        <div
          className="pointer-events-auto absolute left-[8%] top-[7%] z-10 flex items-center gap-2.5 rounded-[14px] border border-cyan-600/15 bg-white/90 px-3 py-2 shadow-[0_10px_24px_rgba(15,23,42,0.09)] backdrop-blur-md lg:left-[18%] lg:top-[16%] xl:px-4 xl:py-2.5 dark:border-cyan-300/25 dark:bg-[#052c48]/[0.72] dark:shadow-[0_10px_28px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(165,243,252,0.18)]"
          style={{ animation: 'hero-float 6s ease-in-out infinite' }}
        >
          <IoPeople
            className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#44ecfe] dark:[filter:drop-shadow(0_0_10px_rgba(56,232,255,0.5))]"
            aria-hidden="true"
          />
          <div className="leading-tight">
            <div className="font-display text-[12px] font-semibold text-slate-900 xl:text-[13px] dark:text-white">
              Seamless
            </div>
            <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 xl:text-[11px] dark:text-[#b2c7d9]">
              Collaboration
            </div>
          </div>
        </div>

        {/* 2. Top-Right: Real-Time Monitoring */}
        <div
          className="pointer-events-auto absolute right-[3%] top-[8%] z-10 flex items-center gap-2.5 rounded-[14px] border border-cyan-600/15 bg-white/90 px-3 py-2 shadow-[0_10px_24px_rgba(15,23,42,0.09)] backdrop-blur-md lg:right-[3%] lg:top-[16%] xl:px-4 xl:py-2.5 dark:border-cyan-300/25 dark:bg-[#052c48]/[0.72] dark:shadow-[0_10px_28px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(165,243,252,0.18)]"
          style={{ animation: 'hero-float 6.5s ease-in-out 0.8s infinite' }}
        >
          <svg
            viewBox="0 0 28 28"
            className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#44ecfe] dark:[filter:drop-shadow(0_0_10px_rgba(56,232,255,0.5))]"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M14 24s-8.4-5.4-11-10C.9 10 2.9 5.3 7.3 4.8c2.5-.3 4.9 1 6.7 3.1 1.8-2.1 4.2-3.4 6.7-3.1 4.4.5 6.4 5.2 4.3 9.2-2.6 4.6-11 10-11 10z"
              fill="currentColor"
            />
            <path
              d="M5.5 13.5h4l1.9-3.8 2.6 6.8 2.2-4.6 1.5 1.6h4.8"
              className="stroke-white dark:stroke-[#04233b]"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div className="leading-tight">
            <div className="font-display text-[12px] font-semibold text-slate-900 xl:text-[13px] dark:text-white">
              Real-Time
            </div>
            <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 xl:text-[11px] dark:text-[#b2c7d9]">
              Monitoring
            </div>
          </div>
        </div>

        {/* 3. Bottom-Left: Smart Coordination */}
        <div
          className="pointer-events-auto absolute bottom-[12%] left-[5%] z-10 flex items-center gap-2.5 rounded-[14px] border border-cyan-600/15 bg-white/90 px-3 py-2 shadow-[0_10px_24px_rgba(15,23,42,0.09)] backdrop-blur-md lg:bottom-[23%] lg:left-[13%] xl:px-4 xl:py-2.5 dark:border-cyan-300/25 dark:bg-[#052d4b]/[0.74] dark:shadow-[0_10px_28px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(165,243,252,0.18)]"
          style={{ animation: 'hero-float 6.2s ease-in-out 1.4s infinite' }}
        >
          <HospitalSvgIcon className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#44ecfe] dark:[filter:drop-shadow(0_0_10px_rgba(56,232,255,0.48))]" />
          <div className="leading-tight">
            <div className="font-display text-[12px] font-semibold text-slate-900 xl:text-[13px] dark:text-white">
              Smart
            </div>
            <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 xl:text-[11px] dark:text-[#b2c7d9]">
              Coordination
            </div>
          </div>
        </div>

        {/* 4. Bottom-Right: Better Outcomes */}
        <div
          className="pointer-events-auto absolute bottom-[9%] right-[3%] z-10 flex items-center gap-2.5 rounded-[14px] border border-cyan-600/15 bg-white/90 px-3 py-2 shadow-[0_10px_24px_rgba(15,23,42,0.09)] backdrop-blur-md lg:bottom-[23%] lg:right-[3%] xl:px-4 xl:py-2.5 dark:border-cyan-300/25 dark:bg-[#052d4b]/[0.74] dark:shadow-[0_10px_28px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(165,243,252,0.18)]"
          style={{ animation: 'hero-float 6.8s ease-in-out 2s infinite' }}
        >
          <IoShieldCheckmark
            className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#44ecfe] dark:[filter:drop-shadow(0_0_10px_rgba(56,232,255,0.5))]"
            aria-hidden="true"
          />
          <div className="leading-tight">
            <div className="font-display text-[12px] font-semibold text-slate-900 xl:text-[13px] dark:text-white">
              Better
            </div>
            <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 xl:text-[11px] dark:text-[#b2c7d9]">
              Outcomes
            </div>
          </div>
        </div>
      </div>

      {/* Main Editorial + Bottom Dock Content Wrapper */}
      <div className="relative z-20 mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between px-6 pb-3.5 pt-2 lg:px-10 lg:pb-4 lg:pt-3">
        {/* Left Editorial Column */}
        <div className="flex flex-1 flex-col justify-center">
          <div className="max-w-[540px] lg:-mt-1">
            {/* Eyebrow Pill + Vertical Rule + Network Label */}
            <div className="flex flex-wrap items-center gap-3.5">
              <span className="inline-flex items-center gap-2 rounded-full border border-cyan-600/20 bg-white/85 px-3.5 py-1.5 shadow-sm backdrop-blur-md dark:border-cyan-300/35 dark:bg-[#0a415a]/85 dark:shadow-[0_0_24px_rgba(34,211,238,0.2)]">
                <svg
                  viewBox="0 0 20 14"
                  className="h-3.5 w-4 text-[#0891b2] dark:text-[#5ef2ea]"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M1 7.5h4l2-5 3 9 2.2-6 1.8 2h5"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#0e7490] dark:text-[#9ef8ff]">
                  01 • CARDIAC CARE
                </span>
              </span>
              <span
                className="hidden h-4 w-px bg-slate-300 sm:inline-block dark:bg-white/20"
                aria-hidden="true"
              />
              <span className="text-[13px] font-normal text-slate-600 dark:text-[#a6bdd0]">
                National Care &amp; Emergency Network
              </span>
            </div>

            {/* 3-Line Display Headline */}
            <h1 className="mt-4 font-display text-[clamp(2.1rem,3.55vw,3.45rem)] font-extrabold leading-[1.06] tracking-[-0.032em] text-[#081b33] dark:text-white">
              <span className="block lg:whitespace-nowrap">No missed connections</span>
              <span className="block">in the moments</span>
              <span className="block">
                <span className="inline-block bg-gradient-to-r from-[#0891b2] via-[#2563eb] to-[#db2777] bg-clip-text text-transparent dark:from-[#5ef4ee] dark:via-[#9ea1fa] dark:to-[#df82d0]">
                  that matter.
                </span>
              </span>
            </h1>

            {/* 3-Line Subtitle */}
            <p className="mt-3.5 max-w-[445px] text-[14px] leading-[1.58] text-slate-600 xl:mt-4 xl:max-w-[480px] xl:text-[15px] dark:text-[#dce7f2]">
              MedSphere AI connects patients, specialists, and hospitals through an intelligent care
              network — for faster decisions, better treatment, and healthier lives.
            </p>

            {/* Primary & Secondary CTAs */}
            <div className="mt-5 flex flex-wrap items-center gap-4 xl:mt-6">
              <Link
                to="/register"
                className="inline-flex h-[44px] items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#06b6d4] via-[#0891b2] to-[#0284c7] px-6 text-[14px] font-semibold text-white shadow-[0_10px_28px_rgba(8,145,178,0.32)] transition hover:brightness-110 xl:h-[48px] xl:px-7 xl:text-[14.5px] dark:from-[#4cf3ee] dark:via-[#2ee0f5] dark:to-[#10bcef] dark:text-[#021929] dark:shadow-[0_0_28px_rgba(34,211,238,0.42)]"
              >
                Create Health ID
                <IoArrowForwardOutline className="h-4 w-4" aria-hidden="true" />
              </Link>

              <button
                type="button"
                onClick={() => setDemoOpen(true)}
                className="inline-flex h-[44px] items-center justify-center gap-2.5 rounded-full border border-slate-300/90 bg-white/85 px-6 text-[14px] font-medium text-slate-800 shadow-sm backdrop-blur-md transition hover:border-cyan-500/50 hover:bg-white xl:h-[48px] xl:px-7 xl:text-[14.5px] dark:border-cyan-200/35 dark:bg-[#041d32]/60 dark:text-slate-100 dark:hover:border-cyan-300/60 dark:hover:bg-white/10"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-700/80 text-slate-800 dark:border-white/85 dark:text-white">
                  <IoPlay className="ml-0.5 h-2.5 w-2.5" aria-hidden="true" />
                </span>
                Watch Demo
              </button>
            </div>

            {/* 3-Stat Trust Row */}
            <div className="mt-5 flex flex-wrap items-center gap-5 xl:mt-6 xl:gap-7">
              <div className="flex items-center gap-2.5">
                <IoPeople
                  className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#42ebfe]"
                  aria-hidden="true"
                />
                <div className="leading-tight">
                  <div className="font-display text-[15px] font-bold text-slate-900 xl:text-[16.5px] dark:text-white">
                    10M+
                  </div>
                  <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 dark:text-[#a6bdd0]">
                    Patients Supported
                  </div>
                </div>
              </div>

              <span
                aria-hidden="true"
                className="hidden h-7 w-px bg-slate-300/85 sm:inline-block dark:bg-white/15"
              />

              <div className="flex items-center gap-2.5">
                <HospitalSvgIcon className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#42ebfe]" />
                <div className="leading-tight">
                  <div className="font-display text-[15px] font-bold text-slate-900 xl:text-[16.5px] dark:text-white">
                    500+
                  </div>
                  <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 dark:text-[#a6bdd0]">
                    Hospitals Connected
                  </div>
                </div>
              </div>

              <span
                aria-hidden="true"
                className="hidden h-7 w-px bg-slate-300/85 sm:inline-block dark:bg-white/15"
              />

              <div className="flex items-center gap-2.5">
                <IoShieldCheckmark
                  className="h-5 w-5 shrink-0 text-[#0891b2] xl:h-6 xl:w-6 dark:text-[#42ebfe]"
                  aria-hidden="true"
                />
                <div className="leading-tight">
                  <div className="font-display text-[15px] font-bold text-slate-900 xl:text-[16.5px] dark:text-white">
                    99.9%
                  </div>
                  <div className="mt-0.5 text-[10.5px] font-normal text-slate-500 dark:text-[#a6bdd0]">
                    Uptime &amp; Security
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width Bottom Glass Feature Dock */}
        <div className="mt-4 w-full lg:mt-2">
          <div className="grid grid-cols-1 divide-y divide-slate-200/75 rounded-[22px] border border-cyan-600/15 bg-white/90 shadow-[0_14px_38px_rgba(15,23,42,0.08)] backdrop-blur-xl sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x lg:divide-slate-200/75 dark:divide-white/[0.09] dark:border-cyan-300/[0.2] dark:bg-transparent dark:bg-gradient-to-r dark:from-[#04223b]/[0.86] dark:via-[#052743]/[0.86] dark:to-[#052946]/[0.86] dark:shadow-[0_18px_46px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(165,243,252,0.16)] dark:lg:divide-white/[0.09]">
            {FEATURE_DOCK_ITEMS.map((item) => {
              const inner = (
                <>
                  <DockIcon kind={item.icon} />
                  <span className="min-w-0 leading-tight">
                    <span className="block font-display text-[13.5px] font-semibold text-slate-900 transition group-hover:text-[#0891b2] xl:text-[14px] dark:text-white dark:group-hover:text-[#7cf4ff]">
                      {item.title}
                    </span>
                    <span className="mt-1 block truncate text-[11px] font-normal text-slate-500 dark:text-[#9eb4c8]">
                      {item.subtitle}
                    </span>
                  </span>
                </>
              );

              return item.isAnchor ? (
                <a
                  key={item.title}
                  href={item.to}
                  className="group flex items-center gap-3.5 px-5 py-3.5 transition hover:bg-slate-50/70 lg:px-6 lg:py-[15px] xl:px-7 xl:py-[18px] dark:hover:bg-white/[0.04]"
                >
                  {inner}
                </a>
              ) : (
                <Link
                  key={item.title}
                  to={item.to}
                  className="group flex items-center gap-3.5 px-5 py-3.5 transition hover:bg-slate-50/70 lg:px-6 lg:py-[15px] xl:px-7 xl:py-[18px] dark:hover:bg-white/[0.04]"
                >
                  {inner}
                </Link>
              );
            })}
          </div>
        </div>

        {/* Bottom-Center Scroll to Explore Indicator with Subtle Flanking Hairlines */}
        <div className="mt-2.5 flex items-center justify-center gap-3">
          <span
            aria-hidden="true"
            className="hidden h-px w-28 bg-gradient-to-r from-transparent to-slate-300/85 sm:block dark:to-white/25"
          />
          <button
            type="button"
            onClick={handleScrollExplore}
            className="group inline-flex items-center gap-2 text-[12px] font-medium text-slate-600 transition hover:text-slate-950 dark:text-[#b4c7d9] dark:hover:text-white"
          >
            <svg
              viewBox="0 0 14 22"
              className="h-[20px] w-[13px] shrink-0 text-slate-500 transition group-hover:text-[#0891b2] dark:text-[#a8bfd4] dark:group-hover:text-[#3ee9fc]"
              fill="none"
              aria-hidden="true"
            >
              <rect
                x="1"
                y="1"
                width="12"
                height="20"
                rx="6"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <line
                x1="7"
                y1="5.2"
                x2="7"
                y2="8.8"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <span>Scroll to explore</span>
          </button>
          <span
            aria-hidden="true"
            className="hidden h-px w-28 bg-gradient-to-l from-transparent to-slate-300/85 sm:block dark:to-white/25"
          />
        </div>
      </div>

      {/* Watch Demo Modal */}
      {demoOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="demo-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
          onClick={() => setDemoOpen(false)}
        >
          <div
            className="relative w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-cyan-300/20 dark:bg-[#041d31] dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setDemoOpen(false)}
              aria-label="Close demo preview"
              className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-slate-600 transition hover:bg-slate-200 hover:text-slate-950 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <IoCloseOutline className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/25 bg-cyan-50 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#0e7490] dark:border-cyan-400/30 dark:bg-cyan-500/15 dark:text-cyan-200">
              <IoPulseOutline className="h-3.5 w-3.5" aria-hidden="true" />
              Platform Walkthrough
            </div>

            <h2
              id="demo-modal-title"
              className="mt-3 font-display text-2xl font-bold text-slate-950 dark:text-white"
            >
              One Health ID across every care pathway
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
              Explore how MedSphere AI connects verified specialist booking, encrypted telemedicine,
              live hospital bed availability, blood donor alerts, and one-tap Emergency SOS.
            </p>

            <div className="mt-5 grid gap-2.5 text-sm">
              <Link
                to="/register"
                onClick={() => setDemoOpen(false)}
                className="flex items-center justify-between rounded-2xl border border-cyan-500/25 bg-cyan-50 px-4 py-3 font-semibold text-[#0e7490] transition hover:bg-cyan-100 dark:border-cyan-300/25 dark:bg-cyan-500/15 dark:text-cyan-100 dark:hover:bg-cyan-500/25"
              >
                <span>Create your Citizen Health ID</span>
                <IoArrowForwardOutline className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/app/directory"
                onClick={() => setDemoOpen(false)}
                className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 font-medium text-slate-800 transition hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:bg-white/10"
              >
                <span>Browse 76+ verified specialists</span>
                <IoArrowForwardOutline className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/app/emergency"
                onClick={() => setDemoOpen(false)}
                className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 font-medium text-slate-800 transition hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:bg-white/10"
              >
                <span>Inspect Emergency SOS &amp; dispatch flow</span>
                <IoArrowForwardOutline className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
