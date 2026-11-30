import { Link } from 'react-router-dom';
import { MedSphereLogo, Navbar } from './landing/Navbar';
import { HeartHero } from './landing/HeartHero';
import {
  AboutSection,
  AiAndTrustSection,
  DepartmentsSection,
  DoctorFinderSection,
  FaqSection,
  LifesavingCommandSection,
  NetworkImpactBand,
  RolesSection,
  ServicesSection,
  UrgentBannerAndCta,
} from './landing/sections';

export default function Landing() {
  return (
    <div className="min-h-screen overflow-x-clip bg-[#f4f9fc] font-sans text-slate-900 dark:bg-[#011327] dark:text-white">
      <Navbar />

      <main>
        <HeartHero />
        <NetworkImpactBand />
        <AboutSection />
        <DepartmentsSection />
        <ServicesSection />
        <DoctorFinderSection />
        <LifesavingCommandSection />
        <AiAndTrustSection />
        <RolesSection />
        <FaqSection />
        <UrgentBannerAndCta />
      </main>

      <footer className="relative overflow-hidden border-t border-slate-200/90 bg-[#f8fbfd] text-slate-900 dark:border-cyan-300/15 dark:bg-[#010e1e] dark:text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 hidden h-32 dark:block"
          style={{
            background:
              'radial-gradient(ellipse 60% 100% at 50% 0%, rgba(34, 211, 238, 0.1), transparent 75%)',
          }}
        />
        <div className="container relative px-4 py-14">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]">
            <div>
              <MedSphereLogo />
              <p className="mt-4 max-w-sm text-sm leading-6 text-slate-600 dark:text-[#94abbe]">
                National care coordination and emergency response platform uniting patients,
                specialists, hospitals, laboratories, blood banks, and paramedics.
              </p>
              <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-mono text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/10 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500 dark:bg-emerald-400" />
                All clinical networks operational
              </div>
              <p className="mt-3 font-mono text-[11px] text-slate-500 dark:text-[#6e8ba3]">
                Verified Health ID • 24/7 Emergency SOS • Offline Medical Card Ready
              </p>
            </div>

            <div>
              <p className="font-display text-sm font-bold text-slate-950 dark:text-white">Care</p>
              <div className="mt-4 grid gap-2.5 text-sm text-slate-600 dark:text-[#94abbe]">
                <Link to="/app/directory" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Browse specialists
                </Link>
                <Link to="/app/appointments" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Appointments
                </Link>
                <Link to="/app/consult" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Telemedicine
                </Link>
                <Link to="/app/records" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Medical records
                </Link>
              </div>
            </div>

            <div>
              <p className="font-display text-sm font-bold text-slate-950 dark:text-white">Lifesaving</p>
              <div className="mt-4 grid gap-2.5 text-sm text-slate-600 dark:text-[#94abbe]">
                <Link to="/app/emergency" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Emergency SOS
                </Link>
                <Link to="/app/blood-network" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Blood network
                </Link>
                <Link to="/app/organ-registry" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Organ registry
                </Link>
                <Link to="/app/bed-booking" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Hospital beds
                </Link>
              </div>
            </div>

            <div>
              <p className="font-display text-sm font-bold text-slate-950 dark:text-white">Workspaces</p>
              <div className="mt-4 grid gap-2.5 text-sm text-slate-600 dark:text-[#94abbe]">
                <Link to="/register" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Citizen Health ID
                </Link>
                <Link to="/login" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Doctor portal
                </Link>
                <Link to="/login" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Hospital operations
                </Link>
                <Link to="/login" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Lab &amp; blood bank
                </Link>
              </div>
            </div>

            <div>
              <p className="font-display text-sm font-bold text-slate-950 dark:text-white">Platform</p>
              <div className="mt-4 grid gap-2.5 text-sm text-slate-600 dark:text-[#94abbe]">
                <a href="#about" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  About MedSphere
                </a>
                <a href="#departments" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Departments
                </a>
                <a href="#intelligence" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  Care Navigator AI
                </a>
                <a href="#faq" className="transition hover:text-[#0891b2] dark:hover:text-[#67e8f9]">
                  FAQ
                </a>
              </div>
            </div>
          </div>

          <div className="mt-12 flex flex-col gap-3 border-t border-slate-200 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between dark:border-cyan-300/10 dark:text-[#6e8ba3]">
            <p>© {new Date().getFullYear()} MedSphere AI. All rights reserved.</p>
            <p className="max-w-xl">
              MedSphere AI provides informational and care-coordination tools. It does not replace
              diagnosis, treatment, or advice from licensed healthcare professionals.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
