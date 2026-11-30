import { ThemeToggle } from '@/components/ui/ToastHost';
import type { ReactNode } from 'react';
import { ToastHost } from '@/components/ui/ToastHost';
import { NavLink, Outlet, useNavigate, Link } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IoGridOutline, IoCalendarOutline, IoVideocamOutline, IoWaterOutline,
  IoBodyOutline, IoMedkitOutline, IoStatsChartOutline, IoPeopleOutline,
  IoNotificationsOutline, IoMenuOutline, IoLogOutOutline, IoShieldCheckmarkOutline,
  IoBusinessOutline, IoSearchOutline, IoBeakerOutline, IoMedicalOutline, IoDocumentTextOutline, IoBedOutline,
  IoCloseOutline,
  IoCarOutline,
  IoShieldOutline,
  IoChatbubblesOutline,
  IoGlobeOutline,
  IoSparklesOutline,
} from 'react-icons/io5';
import { MobileBottomNav } from './MobileBottomNav';
import { BrandLogo } from './BrandLogo';
import { cn, initials, timeAgo } from '@/lib/utils';
import { SUPPORTED_LOCALES, type TranslationKey, useI18n } from '@/lib/i18n';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { useNotifications } from '@/hooks/queries/useNotificationQueries';
import type { Role } from '@/types';

interface NavItem { to: string; labelKey: TranslationKey; icon: ReactNode }

const NAV: Partial<Record<Role, NavItem[]>> = {
  citizen: [
    { to: '/app/citizen', labelKey: 'nav.dashboard', icon: <IoGridOutline /> },
    { to: '/app/ai-assistant', labelKey: 'nav.aiAssistant', icon: <IoSparklesOutline /> },
    { to: '/app/directory', labelKey: 'nav.directory', icon: <IoBusinessOutline /> },
    { to: '/app/appointments', labelKey: 'nav.appointments', icon: <IoCalendarOutline /> },
    { to: '/app/bed-booking', labelKey: 'nav.bedBooking', icon: <IoBedOutline /> },
    { to: '/app/consult', labelKey: 'nav.telemedicine', icon: <IoVideocamOutline /> },
    { to: '/app/messages', labelKey: 'nav.messages', icon: <IoChatbubblesOutline /> },
    { to: '/app/records', labelKey: 'nav.records', icon: <IoDocumentTextOutline /> },
    { to: '/app/blood-network', labelKey: 'nav.blood', icon: <IoWaterOutline /> },
    { to: '/app/organ-registry', labelKey: 'nav.organDonation', icon: <IoBodyOutline /> },
    { to: '/app/emergency', labelKey: 'nav.emergencySos', icon: <IoMedkitOutline /> },
  ],
  doctor: [
    { to: '/app/doctor', labelKey: 'nav.dashboard', icon: <IoGridOutline /> },
    { to: '/app/doctor/patients', labelKey: 'nav.patients', icon: <IoPeopleOutline /> },
    { to: '/app/doctor/schedule', labelKey: 'nav.schedule', icon: <IoCalendarOutline /> },
    { to: '/app/consult', labelKey: 'nav.consultations', icon: <IoVideocamOutline /> },
    { to: '/app/messages', labelKey: 'nav.messages', icon: <IoChatbubblesOutline /> },
    { to: '/app/emergency', labelKey: 'nav.emergencySos', icon: <IoMedkitOutline /> },
  ],
  hospital: [
    { to: '/app/hospital', labelKey: 'nav.overview', icon: <IoBusinessOutline /> },
    { to: '/app/hospital/beds', labelKey: 'nav.bedManagement', icon: <IoBedOutline /> },
    { to: '/app/hospital/inpatient', labelKey: 'nav.inpatientOps', icon: <IoPeopleOutline /> },
    { to: '/app/hospital/queue', labelKey: 'nav.clinicalQueue', icon: <IoCalendarOutline /> },
    { to: '/app/hospital/laboratory', labelKey: 'nav.laboratory', icon: <IoBeakerOutline /> },
    { to: '/app/hospital/blood', labelKey: 'nav.bloodRequisition', icon: <IoWaterOutline /> },
    { to: '/app/organ', labelKey: 'nav.organCoordination', icon: <IoBodyOutline /> },
  ],
  blood_bank: [{ to: '/app/blood', labelKey: 'nav.bloodBank', icon: <IoWaterOutline /> }],
  organ_authority: [{ to: '/app/organ', labelKey: 'nav.matchingEngine', icon: <IoBodyOutline /> }],
  emergency_operator: [{ to: '/app/emergency-dispatch', labelKey: 'nav.emergencies', icon: <IoMedkitOutline /> }],
  ambulance_driver: [{ to: '/app/ambulance', labelKey: 'nav.ambulanceResponse', icon: <IoCarOutline /> }],
  emergency_responder: [{ to: '/app/agency-response', labelKey: 'nav.agencyResponse', icon: <IoShieldOutline /> }],
  laboratory: [{ to: '/app/laboratory', labelKey: 'nav.laboratory', icon: <IoBeakerOutline /> }],
  pharmacy: [{ to: '/app/pharmacy', labelKey: 'nav.pharmacy', icon: <IoMedicalOutline /> }],
  government: [
    { to: '/app/gov', labelKey: 'nav.publicHealth', icon: <IoStatsChartOutline /> },
    { to: '/app/research', labelKey: 'nav.clinicalResearch', icon: <IoBeakerOutline /> },
  ],
  researcher: [
    { to: '/app/research', labelKey: 'nav.researchStudies', icon: <IoBeakerOutline /> },
    { to: '/app/gov', labelKey: 'nav.publicHealth', icon: <IoStatsChartOutline /> },
  ],
  admin: [
    { to: '/app/admin', labelKey: 'nav.admin', icon: <IoShieldCheckmarkOutline /> },
    { to: '/app/gov', labelKey: 'nav.analytics', icon: <IoStatsChartOutline /> },
    { to: '/app/research', labelKey: 'nav.researchGovernance', icon: <IoBeakerOutline /> },
    { to: '/app/emergency-dispatch', labelKey: 'nav.emergencies', icon: <IoMedkitOutline /> },
    { to: '/app/blood', labelKey: 'nav.bloodBank', icon: <IoWaterOutline /> },
    { to: '/app/organ', labelKey: 'nav.organNetwork', icon: <IoBodyOutline /> },
  ],
  super_admin: [
    { to: '/app/admin', labelKey: 'nav.admin', icon: <IoShieldCheckmarkOutline /> },
    { to: '/app/gov', labelKey: 'nav.analytics', icon: <IoStatsChartOutline /> },
    { to: '/app/research', labelKey: 'nav.researchGovernance', icon: <IoBeakerOutline /> },
    { to: '/app/emergency-dispatch', labelKey: 'nav.emergencies', icon: <IoMedkitOutline /> },
    { to: '/app/blood', labelKey: 'nav.bloodBank', icon: <IoWaterOutline /> },
    { to: '/app/organ', labelKey: 'nav.organNetwork', icon: <IoBodyOutline /> },
  ],
  volunteer: [
    { to: '/app/blood-network', labelKey: 'nav.blood', icon: <IoWaterOutline /> },
    { to: '/app/organ-registry', labelKey: 'nav.organDonation', icon: <IoBodyOutline /> },
    { to: '/app/emergency', labelKey: 'nav.emergencySos', icon: <IoMedkitOutline /> },
  ],
};

function NotificationBell() {
  const { data, unread, markRead, markAllRead } = useNotifications();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`${t('shell.notifications')}${unread ? `, ${unread} unread` : ''}`}
        className="relative rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-surface-dark-muted">
        <IoNotificationsOutline className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute end-0 z-40 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-surface shadow-xl dark:border-white/10 dark:bg-surface-dark-soft">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-white/5">
            <p className="text-sm font-semibold">{t('shell.notifications')}</p>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="text-xs font-medium text-brand-600 hover:underline"
              >
                {t('shell.markAllRead')}
              </button>
            )}
          </div>
          <ul className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
            {(data ?? []).slice(0, 12).map((n) => {
              const route = typeof n.data?.route === 'string' && n.data.route.startsWith('/app/') ? n.data.route : null;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.read_at) void markRead(n.id);
                      if (route) {
                        setOpen(false);
                        navigate(route);
                      }
                    }}
                    className={cn(
                      'w-full px-4 py-3 text-start text-sm transition-colors hover:bg-slate-50 dark:hover:bg-surface-dark-muted',
                      !n.read_at && 'bg-brand-50/50 dark:bg-brand-950/30',
                    )}
                  >
                    <p className="font-medium text-slate-800 dark:text-slate-100">{n.title}</p>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{n.body}</p>}
                    <p className="mt-1 text-[10px] uppercase tracking-wide text-slate-400">
                      {timeAgo(n.created_at)}{route ? ' · Open' : ''}
                    </p>
                  </button>
                </li>
              );
            })}
            {(data ?? []).length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-400">{t('shell.allCaughtUp')}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function LocaleQuickSwitcher({ showOnMobile = false }: { showOnMobile?: boolean }) {
  const { locale, setLocale } = useI18n();
  return (
    <label
      className={cn(
        'items-center gap-1.5 rounded-xl border border-slate-200/80 bg-surface px-2.5 py-1.5 text-xs text-slate-600 dark:border-white/10 dark:bg-surface-dark-muted dark:text-slate-300',
        showOnMobile ? 'inline-flex w-full justify-between' : 'hidden sm:inline-flex',
      )}
    >
      <span className="inline-flex items-center gap-1.5">
        <IoGlobeOutline className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        <span className={showOnMobile ? 'font-medium' : 'sr-only'}>Language</span>
      </span>
      <select
        aria-label="Interface language"
        value={locale}
        onChange={(e) => setLocale(e.target.value as typeof locale)}
        className="bg-transparent text-xs font-medium outline-none cursor-pointer"
      >
        {SUPPORTED_LOCALES.map((loc) => (
          <option key={loc.code} value={loc.code} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-white">
            {loc.nativeLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

const SEARCH_TARGETS: Partial<Record<Role, { to: string; labelKey: TranslationKey }>> = {
  citizen: { to: '/app/directory', labelKey: 'shell.searchCitizens' },
  doctor: { to: '/app/doctor/patients', labelKey: 'shell.searchPatients' },
  hospital: { to: '/app/hospital/queue', labelKey: 'shell.searchQueue' },
};

export function AppShell() {
  const { profile, signOut } = useAuthStore();
  const { sidebarOpen, setSidebarOpen } = useUiStore();
  const { t, dir } = useI18n();
  const navigate = useNavigate();
  const items = useMemo(() => (profile ? (NAV[profile.role] ?? NAV.citizen!) : []), [profile]);
  const searchTarget = profile ? SEARCH_TARGETS[profile.role] : undefined;

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen, setSidebarOpen]);

  const renderNav = (onItemClick?: () => void) => (
    <nav aria-label="Primary" className="flex flex-1 flex-col gap-1 p-3 overflow-y-auto">
      {items.map((item) => (
        <NavLink key={item.to} to={item.to} end onClick={onItemClick}
          className={({ isActive }) => cn(
            'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors [&_svg]:h-5 [&_svg]:w-5',
            isActive
              ? 'bg-brand-600 text-white shadow-lift'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-surface-dark-muted',
          )}>
          {item.icon}
          {t(item.labelKey)}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div dir={dir} className="flex h-screen overflow-hidden">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[100] focus:rounded-xl focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        {t('shell.skipToMain')}
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-e border-slate-200 bg-surface lg:flex dark:border-white/10 dark:bg-surface-dark-soft">
        <div className="flex items-center gap-2.5 px-5 py-4">
          <BrandLogo />
        </div>
        {renderNav()}
        <div className="border-t border-slate-100 p-3 dark:border-white/5">
          <button onClick={() => void signOut().then(() => navigate('/login'))}
            className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-surface-dark-muted">
            <IoLogOutOutline className="h-5 w-5" /> {t('shell.signOut')}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm transition-opacity duration-200"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="absolute start-0 top-0 flex h-full w-72 flex-col bg-surface shadow-2xl transition-transform duration-200 dark:bg-surface-dark-soft">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3 dark:border-white/5">
              <BrandLogo compact />
              <button onClick={() => setSidebarOpen(false)} aria-label={t('shell.closeMenu')} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-surface-dark-muted">
                <IoCloseOutline className="h-5 w-5" />
              </button>
            </div>
            {renderNav(() => setSidebarOpen(false))}
            <div className="border-t border-slate-100 p-4 dark:border-white/5 space-y-2">
              <LocaleQuickSwitcher showOnMobile />
              <Link to="/app/profile" onClick={() => setSidebarOpen(false)} className="flex items-center gap-3 rounded-xl p-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-surface-dark-muted">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700 dark:bg-brand-900 dark:text-brand-200">
                  {profile ? initials(profile.full_name) : '…'}
                </div>
                <div className="min-w-0 flex-1 truncate">
                  <p className="text-sm font-medium truncate">{profile?.full_name}</p>
                  <p className="text-xs text-slate-400 capitalize">{profile?.role.replace('_', ' ')}</p>
                </div>
              </Link>
              <button onClick={() => void signOut().then(() => navigate('/login'))}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40">
                <IoLogOutOutline className="h-5 w-5" /> {t('shell.signOut')}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-surface/80 px-4 py-3 backdrop-blur dark:border-white/10 dark:bg-surface-dark-soft/80">
          <button className="rounded-xl p-2 hover:bg-slate-100 lg:hidden dark:hover:bg-surface-dark-muted"
            onClick={() => setSidebarOpen(true)} aria-label={t('shell.openMenu')}>
            <IoMenuOutline className="h-5 w-5" />
          </button>
          {searchTarget && (
            <button onClick={() => navigate(searchTarget.to)} aria-label="Global search"
              className="hidden items-center gap-2 rounded-xl bg-surface-muted px-3.5 py-2 text-sm text-slate-400 whitespace-nowrap truncate sm:flex sm:w-80 dark:bg-surface-dark-muted">
              <IoSearchOutline className="h-4 w-4 shrink-0" />
              <span className="truncate">{t(searchTarget.labelKey)}</span>
            </button>
          )}
          <div className="flex-1" />
          <LocaleQuickSwitcher />
          <ThemeToggle />
          <NotificationBell />
          <Link to="/app/profile" className="flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-surface-dark-muted p-1.5 -m-1.5 rounded-xl transition-colors">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700 dark:bg-brand-900 dark:text-brand-200">
              {profile ? initials(profile.full_name) : '…'}
            </div>
            <div className="hidden sm:block">
              <p className="text-sm font-medium leading-tight whitespace-nowrap">{profile?.full_name}</p>
              <p className="text-xs capitalize leading-tight text-slate-400 whitespace-nowrap">{profile?.role.replace('_', ' ')}</p>
            </div>
          </Link>
        </header>
        <main id="main" className="flex-1 overflow-y-auto p-4 pb-24 sm:p-6 sm:pb-24 lg:pb-6">
          <Outlet />
        </main>
      </div>
      <MobileBottomNav />
      <ToastHost />
    </div>
  );
}
