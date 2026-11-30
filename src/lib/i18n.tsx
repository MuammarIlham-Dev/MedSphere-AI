import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';

export type Locale = 'en' | 'bn' | 'ar';

export const SUPPORTED_LOCALES: ReadonlyArray<{ code: Locale; label: string; nativeLabel: string }> = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা' },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية' },
];

const MESSAGES = {
  en: {
    'common.save': 'Save',
    'common.cancel': 'Cancel',
    'common.close': 'Close',
    'common.bookNow': 'Book new',
    'common.print': 'Print',
    'common.download': 'Download',
    'dashboard.hello': 'Hello',
    'dashboard.digitalHealthId': 'Digital Health ID',
    'dashboard.aiSymptomChecker': 'AI Symptom Checker',
    'dashboard.emergencySos': 'Emergency SOS',
    'dashboard.upcomingAppointments': 'Upcoming appointments',
    'dashboard.upcomingSubtitle': 'Your next consultations',
    'dashboard.healthMetrics': 'Health Metrics',
    'dashboard.healthMetricsSubtitle': 'Calculated from your profile data',
    'dashboard.quickShortcuts': 'Care Shortcuts',
    'dashboard.careMessages': 'Care Messages',
    'dashboard.diagnosticsLabs': 'Diagnostics & Home Labs',
    'dashboard.familyDependents': 'Family & Dependents',
    'directory.findDoctor': 'Find Doctor',
    'directory.clearFilters': 'Clear filters',
    'directory.allTypes': 'All Consult Types',
    'directory.clinicOnly': 'In-Clinic',
    'directory.videoOnly': 'Video Consult',
    'directory.allLanguages': 'All Languages',
    'directory.viewReviews': 'Reviews',
    'records.title': 'My Health Profile',
    'records.subtitle': 'Access your medical records, immunizations, lab reports, prescriptions, documents, and care ledger securely.',
    'records.referralsTitle': 'Open Clinical Specialist Referrals',
    'records.bookSpecialist': 'Book Specialist',
    'records.diagnosticsTitle': 'Diagnostic Orders & Home Phlebotomy',
    'records.printAvs': 'Print Visit Summary (AVS)',
    'records.immunizationTitle': 'Immunization & Vaccination Ledger',
    'records.careLedgerTitle': 'Itemized Care Ledger & Receipts',
    'profile.title': 'Profile Settings',
    'profile.subtitle': 'Manage your personal information and preferences',
    'profile.dependentsTitle': 'Family & Dependent Profiles',
    'profile.notificationsTitle': 'Notification Channels & Language Preferences',
    'profile.wearableGdprTitle': 'Wearable FHIR Sync & GDPR Privacy Controls',
    'profile.syncFhir': 'Sync FHIR Observation',
    'profile.downloadArchive': 'Download My Personal Health Archive (JSON)',
    'profile.exportFhirBundle': 'Export FHIR Bundle ($everything)',
    'profile.requestErasure': 'Request Account Erasure',
    'shell.skipToMain': 'Skip to main content',
    'shell.signOut': 'Sign out',
    'shell.notifications': 'Notifications',
    'shell.markAllRead': 'Mark all read',
    'shell.allCaughtUp': "You're all caught up",
    'shell.openMenu': 'Open menu',
    'shell.closeMenu': 'Close menu',
    'shell.searchCitizens': 'Search doctors, hospitals, specialties…',
    'shell.searchPatients': 'Search my patients…',
    'shell.searchQueue': 'Search clinical queue…',
    'nav.dashboard': 'Dashboard',
    'nav.aiAssistant': 'AI Health Assistant',
    'nav.directory': 'Hospital Directory',
    'nav.appointments': 'Doctor Appointments',
    'nav.bedBooking': 'Bed Booking',
    'nav.telemedicine': 'Telemedicine',
    'nav.messages': 'Care Messages',
    'nav.records': 'Medical Records',
    'nav.blood': 'Blood',
    'nav.organDonation': 'Organ Donation',
    'nav.emergencySos': 'Emergency SOS',
    'nav.patients': 'Patients',
    'nav.schedule': 'Schedule',
    'nav.consultations': 'Consultations',
    'nav.overview': 'Overview',
    'nav.bedManagement': 'Bed Management',
    'nav.inpatientOps': 'Inpatient Operations',
    'nav.clinicalQueue': 'Clinical Queue',
    'nav.laboratory': 'Laboratory',
    'nav.bloodRequisition': 'Blood Requisition',
    'nav.organCoordination': 'Organ Coordination',
    'nav.bloodBank': 'Blood Bank',
    'nav.matchingEngine': 'Matching Engine',
    'nav.emergencies': 'Emergencies',
    'nav.ambulanceResponse': 'Ambulance Response',
    'nav.agencyResponse': 'Agency Response',
    'nav.pharmacy': 'Pharmacy',
    'nav.publicHealth': 'Public Health',
    'nav.clinicalResearch': 'Clinical Research',
    'nav.researchStudies': 'Research Studies',
    'nav.admin': 'Admin',
    'nav.analytics': 'Analytics',
    'nav.researchGovernance': 'Research Governance',
    'nav.organNetwork': 'Organ Network',
  },
  bn: {
    'common.save': 'সংরক্ষণ করুন',
    'common.cancel': 'বাতিল',
    'common.close': 'বন্ধ করুন',
    'common.bookNow': 'নতুন বুকিং',
    'common.print': 'প্রিন্ট',
    'common.download': 'ডাউনলোড',
    'dashboard.hello': 'স্বাগতম',
    'dashboard.digitalHealthId': 'ডিজিটাল হেলথ আইডি',
    'dashboard.aiSymptomChecker': 'এআই উপসর্গ পরীক্ষক',
    'dashboard.emergencySos': 'জরুরি এসওএস',
    'dashboard.upcomingAppointments': 'আসন্ন অ্যাপয়েন্টমেন্ট',
    'dashboard.upcomingSubtitle': 'আপনার পরবর্তী পরামর্শসমূহ',
    'dashboard.healthMetrics': 'স্বাস্থ্য সূচক',
    'dashboard.healthMetricsSubtitle': 'আপনার প্রোফাইল তথ্য থেকে হিসাবকৃত',
    'dashboard.quickShortcuts': 'দ্রুত সেবা শর্টকাট',
    'dashboard.careMessages': 'কেয়ার মেসেজ',
    'dashboard.diagnosticsLabs': 'ডায়াগনস্টিকস ও হোম ল্যাব',
    'dashboard.familyDependents': 'পরিবার ও নির্ভরশীল',
    'directory.findDoctor': 'ডাক্তার খুঁজুন',
    'directory.clearFilters': 'ফিল্টার মুছুন',
    'directory.allTypes': 'সকল ধরন',
    'directory.clinicOnly': 'ক্লিনিক ভিজিট',
    'directory.videoOnly': 'ভিডিও পরামর্শ',
    'directory.allLanguages': 'সকল ভাষা',
    'directory.viewReviews': 'রিভিউ',
    'records.title': 'আমার স্বাস্থ্য প্রোফাইল',
    'records.subtitle': 'আপনার মেডিকেল রেকর্ড, টিকা, ল্যাব রিপোর্ট, প্রেসক্রিপশন ও বিলিং নিরাপদে দেখুন।',
    'records.referralsTitle': 'খোলা বিশেষজ্ঞ রেফারেলসমূহ',
    'records.bookSpecialist': 'বিশেষজ্ঞ বুক করুন',
    'records.diagnosticsTitle': 'ডায়াগনস্টিক অর্ডার ও হোম নমুনা সংগ্রহ',
    'records.printAvs': 'ভিজিট সারাংশ প্রিন্ট (AVS)',
    'records.immunizationTitle': 'টিকাদান ও ভ্যাকসিন লেজার',
    'records.careLedgerTitle': 'বিস্তারিত কেয়ার বিলিং ও রসিদ',
    'profile.title': 'প্রোফাইল সেটিংস',
    'profile.subtitle': 'আপনার ব্যক্তিগত তথ্য এবং পছন্দসমূহ পরিচালনা করুন',
    'profile.dependentsTitle': 'পরিবার ও নির্ভরশীল প্রোফাইল',
    'profile.notificationsTitle': 'নোটিফিকেশন চ্যানেল ও ভাষা পছন্দ',
    'profile.wearableGdprTitle': 'ওয়্যারেবল FHIR সিঙ্ক ও GDPR গোপনীয়তা',
    'profile.syncFhir': 'FHIR অবজারভেশন সিঙ্ক',
    'profile.downloadArchive': 'আমার স্বাস্থ্য আর্কাইভ ডাউনলোড (JSON)',
    'profile.exportFhirBundle': 'FHIR বান্ডেল এক্সপোর্ট ($everything)',
    'profile.requestErasure': 'অ্যাকাউন্ট মুছে ফেলার অনুরোধ',
    'shell.skipToMain': 'মূল বিষয়বস্তুতে যান',
    'shell.signOut': 'সাইন আউট',
    'shell.notifications': 'নোটিফিকেশন',
    'shell.markAllRead': 'সব পঠিত চিহ্নিত করুন',
    'shell.allCaughtUp': 'সব আপডেট দেখা হয়েছে',
    'shell.openMenu': 'মেনু খুলুন',
    'shell.closeMenu': 'মেনু বন্ধ করুন',
    'shell.searchCitizens': 'ডাক্তার, হাসপাতাল, বিশেষজ্ঞ খুঁজুন…',
    'shell.searchPatients': 'আমার রোগী খুঁজুন…',
    'shell.searchQueue': 'ক্লিনিক্যাল কিউ খুঁজুন…',
    'nav.dashboard': 'ড্যাশবোর্ড',
    'nav.aiAssistant': 'এআই স্বাস্থ্য সহায়ক',
    'nav.directory': 'হাসপাতাল ডিরেক্টরি',
    'nav.appointments': 'ডাক্তার অ্যাপয়েন্টমেন্ট',
    'nav.bedBooking': 'বেড বুকিং',
    'nav.telemedicine': 'টেলিমেডিসিন',
    'nav.messages': 'কেয়ার মেসেজ',
    'nav.records': 'মেডিকেল রেকর্ড',
    'nav.blood': 'রক্ত',
    'nav.organDonation': 'অঙ্গ দান',
    'nav.emergencySos': 'জরুরি এসওএস',
    'nav.patients': 'রোগী',
    'nav.schedule': 'সময়সূচী',
    'nav.consultations': 'পরামর্শ',
    'nav.overview': 'সারসংক্ষেপ',
    'nav.bedManagement': 'বেড ব্যবস্থাপনা',
    'nav.inpatientOps': 'ইনপেশেন্ট কার্যক্রম',
    'nav.clinicalQueue': 'ক্লিনিক্যাল কিউ',
    'nav.laboratory': 'ল্যাবরেটরি',
    'nav.bloodRequisition': 'রক্তের চাহিদা',
    'nav.organCoordination': 'অঙ্গ সমন্বয়',
    'nav.bloodBank': 'ব্লাড ব্যাংক',
    'nav.matchingEngine': 'ম্যাচিং ইঞ্জিন',
    'nav.emergencies': 'জরুরি অবস্থা',
    'nav.ambulanceResponse': 'অ্যাম্বুলেন্স সেবা',
    'nav.agencyResponse': 'এজেন্সি রেসপন্স',
    'nav.pharmacy': 'ফার্মেসি',
    'nav.publicHealth': 'জনস্বাস্থ্য',
    'nav.clinicalResearch': 'ক্লিনিক্যাল গবেষণা',
    'nav.researchStudies': 'গবেষণা সমীক্ষা',
    'nav.admin': 'অ্যাডমিন',
    'nav.analytics': 'বিশ্লেষণ',
    'nav.researchGovernance': 'গবেষণা তদারকি',
    'nav.organNetwork': 'অঙ্গ নেটওয়ার্ক',
  },
  ar: {
    'common.save': 'حفظ',
    'common.cancel': 'إلغاء',
    'common.close': 'إغلاق',
    'common.bookNow': 'حجز جديد',
    'common.print': 'طباعة',
    'common.download': 'تنزيل',
    'dashboard.hello': 'مرحباً',
    'dashboard.digitalHealthId': 'الهوية الصحية الرقمية',
    'dashboard.aiSymptomChecker': 'فاحص الأعراض بالذكاء الاصطناعي',
    'dashboard.emergencySos': 'طوارئ SOS',
    'dashboard.upcomingAppointments': 'المواعيد القادمة',
    'dashboard.upcomingSubtitle': 'استشاراتك الطبية التالية',
    'dashboard.healthMetrics': 'المؤشرات الصحية',
    'dashboard.healthMetricsSubtitle': 'محسوبة من بيانات ملفك الشخصي',
    'dashboard.quickShortcuts': 'اختصارات الرعاية',
    'dashboard.careMessages': 'رسائل الرعاية',
    'dashboard.diagnosticsLabs': 'الفحوصات وسحب العينات المنزلي',
    'dashboard.familyDependents': 'العائلة والمعالون',
    'directory.findDoctor': 'ابحث عن طبيب',
    'directory.clearFilters': 'مسح الفلاتر',
    'directory.allTypes': 'جميع أنواع الاستشارة',
    'directory.clinicOnly': 'في العيادة',
    'directory.videoOnly': 'استشارة فيديو',
    'directory.allLanguages': 'جميع اللغات',
    'directory.viewReviews': 'التقييمات',
    'records.title': 'ملفي الصحي',
    'records.subtitle': 'الوصول الآمن إلى السجلات الطبية والتطعيمات وتقارير المختبر والوصفات والفواتير.',
    'records.referralsTitle': 'الإحالات التخصصية المفتوحة',
    'records.bookSpecialist': 'حجز أخصائي',
    'records.diagnosticsTitle': 'طلبات الفحوصات وسحب العينات المنزلي',
    'records.printAvs': 'طباعة ملخص الزيارة (AVS)',
    'records.immunizationTitle': 'سجل التطعيمات واللقاحات',
    'records.careLedgerTitle': 'سجل الفواتير والمطالبات الطبية',
    'profile.title': 'إعدادات الملف الشخصي',
    'profile.subtitle': 'إدارة معلوماتك الشخصية وتفضيلاتك',
    'profile.dependentsTitle': 'ملفات العائلة والمعالين',
    'profile.notificationsTitle': 'قنوات الإشعارات وتفضيلات اللغة',
    'profile.wearableGdprTitle': 'مزامنة FHIR للأجهزة القابلة للارتداء وخصوصية GDPR',
    'profile.syncFhir': 'مزامنة قراءة FHIR',
    'profile.downloadArchive': 'تنزيل أرشيفي الصحي (JSON)',
    'profile.exportFhirBundle': 'تصدير حزمة FHIR ($everything)',
    'profile.requestErasure': 'طلب محو الحساب',
    'shell.skipToMain': 'تخطي إلى المحتوى الرئيسي',
    'shell.signOut': 'تسجيل الخروج',
    'shell.notifications': 'الإشعارات',
    'shell.markAllRead': 'تحديد الكل كمقروء',
    'shell.allCaughtUp': 'لا توجد إشعارات جديدة',
    'shell.openMenu': 'فتح القائمة',
    'shell.closeMenu': 'إغلاق القائمة',
    'shell.searchCitizens': 'ابحث عن الأطباء والمستشفيات والتخصصات…',
    'shell.searchPatients': 'ابحث في مرضاي…',
    'shell.searchQueue': 'ابحث في قائمة الانتظار…',
    'nav.dashboard': 'لوحة التحكم',
    'nav.aiAssistant': 'المساعد الصحي الذكي',
    'nav.directory': 'دليل المستشفيات',
    'nav.appointments': 'مواعيد الأطباء',
    'nav.bedBooking': 'حجز سرير',
    'nav.telemedicine': 'الطب عن بعد',
    'nav.messages': 'رسائل الرعاية',
    'nav.records': 'السجلات الطبية',
    'nav.blood': 'الدم',
    'nav.organDonation': 'التبرع بالأعضاء',
    'nav.emergencySos': 'طوارئ SOS',
    'nav.patients': 'المرضى',
    'nav.schedule': 'الجدول',
    'nav.consultations': 'الاستشارات',
    'nav.overview': 'نظرة عامة',
    'nav.bedManagement': 'إدارة الأسرّة',
    'nav.inpatientOps': 'عمليات التنويم',
    'nav.clinicalQueue': 'قائمة الانتظار السريرية',
    'nav.laboratory': 'المختبر',
    'nav.bloodRequisition': 'طلبات الدم',
    'nav.organCoordination': 'تنسيق الأعضاء',
    'nav.bloodBank': 'بنك الدم',
    'nav.matchingEngine': 'محرك المطابقة',
    'nav.emergencies': 'الطوارئ',
    'nav.ambulanceResponse': 'استجابة الإسعاف',
    'nav.agencyResponse': 'استجابة الجهات',
    'nav.pharmacy': 'الصيدلية',
    'nav.publicHealth': 'الصحة العامة',
    'nav.clinicalResearch': 'الأبحاث السريرية',
    'nav.researchStudies': 'الدراسات البحثية',
    'nav.admin': 'الإدارة',
    'nav.analytics': 'التحليلات',
    'nav.researchGovernance': 'حوكمة الأبحاث',
    'nav.organNetwork': 'شبكة الأعضاء',
  },
} as const satisfies Record<Locale, Record<string, string>>;

export type TranslationKey = keyof typeof MESSAGES.en;

const STORAGE_KEY = 'medsphere_locale';

function normalizeLocale(value: unknown): Locale {
  if (value === 'bn' || value === 'ar' || value === 'en') return value;
  return 'en';
}

function readStoredLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  try {
    return normalizeLocale(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'en';
  }
}

export function applyDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
}

let currentLocale: Locale = readStoredLocale();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Locale {
  return currentLocale;
}

export function setGlobalLocale(next: Locale): void {
  const normalized = normalizeLocale(next);
  currentLocale = normalized;
  applyDocumentLocale(normalized);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // Storage may be unavailable in restricted contexts
    }
  }
  for (const listener of listeners) {
    listener();
  }
}

export function translate(locale: Locale, key: TranslationKey | string, fallback?: string): string {
  const dict = MESSAGES[locale] as Record<string, string>;
  const enDict = MESSAGES.en as Record<string, string>;
  return dict[key] ?? enDict[key] ?? fallback ?? key;
}

interface I18nContextValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey | string, fallback?: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initialLocale,
  children,
}: {
  initialLocale?: Locale;
  children: ReactNode;
}) {
  const storeLocale = useSyncExternalStore(subscribe, getSnapshot, () => 'en' as Locale);

  useEffect(() => {
    if (initialLocale) {
      setGlobalLocale(initialLocale);
    } else {
      applyDocumentLocale(storeLocale);
    }
  }, [initialLocale, storeLocale]);

  const setLocale = useCallback((next: Locale) => {
    setGlobalLocale(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey | string, fallback?: string) => translate(storeLocale, key, fallback),
    [storeLocale],
  );

  return (
    <I18nContext.Provider
      value={{
        locale: storeLocale,
        dir: storeLocale === 'ar' ? 'rtl' : 'ltr',
        setLocale,
        t,
      }}
    >
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  const storeLocale = useSyncExternalStore(subscribe, getSnapshot, () => 'en' as Locale);

  const setLocale = useCallback((next: Locale) => {
    setGlobalLocale(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey | string, fallback?: string) => translate(storeLocale, key, fallback),
    [storeLocale],
  );

  if (ctx) return ctx;
  return {
    locale: storeLocale,
    dir: storeLocale === 'ar' ? 'rtl' : 'ltr',
    setLocale,
    t,
  };
}
