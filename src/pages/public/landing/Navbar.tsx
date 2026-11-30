import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IoArrowForwardOutline,
  IoChevronDownOutline,
  IoCloseOutline,
  IoMenuOutline,
} from 'react-icons/io5';
import { Button } from '@/components/ui/Button';
import { ThemeToggle } from '@/components/ui/ToastHost';

const NAV_LINKS = [
  { href: '#about', label: 'About', hasDropdown: false },
  { href: '#departments', label: 'Departments', hasDropdown: true },
  { href: '#services', label: 'Services', hasDropdown: true },
  { href: '#doctors', label: 'Specialists', hasDropdown: false },
  { href: '#lifesaving', label: 'Lifesaving', hasDropdown: false },
  { href: '#intelligence', label: 'AI & Trust', hasDropdown: false },
  { href: '#faq', label: 'FAQ', hasDropdown: false },
];

export function MedSphereLogo({ inverted = false }: { inverted?: boolean }) {
  return (
    <Link to="/" className="group flex items-center gap-3">
      <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-br from-[#3ad0f9] via-[#1c8fe9] to-[#1755d6] text-white shadow-[0_6px_18px_rgba(14,116,144,0.28)] ring-1 ring-white/25 transition group-hover:-rotate-3 dark:shadow-[0_0_22px_rgba(34,211,238,0.4)]">
        <svg viewBox="0 0 24 24" className="h-[22px] w-[22px] drop-shadow-[0_0_8px_rgba(255,255,255,0.75)]" aria-hidden="true">
          <rect x="9.4" y="3.8" width="5.2" height="16.4" rx="1.4" fill="#ffffff" />
          <rect x="3.8" y="9.4" width="16.4" height="5.2" rx="1.4" fill="#ffffff" />
        </svg>
      </div>
      <div className="leading-none">
        <div
          className={`font-display text-[17.5px] font-bold tracking-[-0.02em] transition-colors ${
            inverted ? 'text-white' : 'text-slate-950 dark:text-white'
          }`}
        >
          MedSphere{' '}
          <span className={inverted ? 'text-[#4ae8f5]' : 'text-[#0891b2] dark:text-[#4ae8f5]'}>
            AI
          </span>
        </div>
        <div
          className={`mt-1 font-sans text-[8.5px] font-medium uppercase tracking-[0.22em] transition-colors ${
            inverted ? 'text-[#8da7bc]' : 'text-slate-500 dark:text-[#8da7bc]'
          }`}
        >
          Connected Healthcare
        </div>
      </div>
    </Link>
  );
}

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [activeHref, setActiveHref] = useState('#about');
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 40);
      if (y < 140) {
        setActiveHref('#about');
        return;
      }
      for (let i = NAV_LINKS.length - 1; i >= 0; i--) {
        const item = NAV_LINKS[i]!;
        const target = document.querySelector(item.href);
        if (target && target.getBoundingClientRect().top <= 160) {
          setActiveHref(item.href);
          return;
        }
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  return (
    <header
      className={`fixed z-50 transition-[height,box-shadow] duration-200 ${
        !scrolled
          ? 'inset-x-0 top-0 h-[66px] border-b border-cyan-600/15 bg-white/80 text-slate-900 shadow-[0_8px_24px_rgba(15,23,42,0.05)] backdrop-blur-md dark:border-cyan-300/[0.12] dark:bg-[#011427]/35 dark:text-white dark:shadow-none'
          : 'inset-x-0 top-0 h-[66px] border-b border-slate-200/85 bg-white/95 text-slate-900 shadow-sm backdrop-blur-xl dark:border-cyan-300/[0.14] dark:bg-[#011327]/95 dark:text-white dark:shadow-[0_12px_36px_rgba(0,0,0,0.45)]'
      }`}
    >
      <div className="mx-auto flex h-full w-full max-w-[1440px] items-center justify-between gap-4 px-4 lg:px-8">
        <div className="flex items-center gap-6">
          <MedSphereLogo />
          <span
            aria-hidden="true"
            className="hidden h-7 w-px bg-slate-300/80 lg:block dark:bg-white/15"
          />
        </div>

        <nav aria-label="Primary navigation" className="hidden items-center gap-5 lg:flex xl:gap-7">
          {NAV_LINKS.map((item) => {
            const isActive = activeHref === item.href;
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setActiveHref(item.href)}
                className={`relative inline-flex items-center gap-1 py-1 text-[13.5px] font-medium transition-colors ${
                  isActive
                    ? 'text-[#0891b2] dark:text-white'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-200/90 dark:hover:text-white'
                }`}
              >
                {item.label}
                {item.hasDropdown && (
                  <IoChevronDownOutline className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-[6px] left-0 right-0 h-[2px] rounded-full bg-[#0891b2] shadow-[0_0_8px_rgba(8,145,178,0.45)] dark:bg-[#38e8ff] dark:shadow-[0_0_12px_rgba(56,232,255,0.95)]"
                  />
                )}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-3.5 sm:gap-5">
          <div className="[&_button]:text-slate-700 [&_button:hover]:bg-slate-100 [&_button:hover]:text-slate-950 dark:[&_button]:text-white dark:[&_button:hover]:bg-white/10 dark:[&_button:hover]:text-white">
            <ThemeToggle />
          </div>

          <Link
            to="/login"
            className="hidden px-2 py-1.5 text-[13.5px] font-medium text-slate-700 transition-colors hover:text-slate-950 sm:inline-flex dark:text-slate-100 dark:hover:text-white"
          >
            Sign in
          </Link>

          <Link
            to="/register"
            className="hidden items-center gap-1.5 rounded-full bg-gradient-to-r from-[#06b6d4] via-[#0891b2] to-[#0284c7] px-5 py-2 text-[13.5px] font-semibold text-white shadow-[0_8px_22px_rgba(8,145,178,0.3)] ring-1 ring-white/20 transition hover:brightness-110 sm:inline-flex dark:from-[#87f5eb] dark:via-[#45def5] dark:to-[#19bcef] dark:text-[#021929] dark:shadow-[0_0_28px_rgba(34,211,238,0.5)]"
          >
            Get started
            <IoArrowForwardOutline className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white/90 text-slate-700 transition hover:bg-slate-100 lg:hidden dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            {mobileOpen ? (
              <IoCloseOutline className="h-5 w-5" aria-hidden="true" />
            ) : (
              <IoMenuOutline className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="mt-2 rounded-2xl border border-slate-200 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur-xl lg:hidden dark:border-cyan-300/15 dark:bg-[#01162b]/95 dark:text-white">
          <nav aria-label="Mobile navigation" className="grid gap-1">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => {
                  setActiveHref(item.href);
                  setMobileOpen(false);
                }}
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/10"
              >
                {item.label}
              </a>
            ))}
            <div className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-200 pt-3 dark:border-cyan-300/15">
              <Link to="/login" onClick={() => setMobileOpen(false)}>
                <Button
                  variant="secondary"
                  className="w-full"
                >
                  Sign in
                </Button>
              </Link>
              <Link to="/register" onClick={() => setMobileOpen(false)}>
                <Button className="w-full bg-gradient-to-r from-[#06b6d4] via-[#0891b2] to-[#0284c7] font-semibold text-white hover:brightness-110 dark:from-[#7ef2eb] dark:via-[#34dff4] dark:to-[#0eb8ee] dark:text-[#021929]">
                  Get started
                </Button>
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
