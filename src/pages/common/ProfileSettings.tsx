import { useAuthStore } from '@/stores/authStore';
import { PageHeader } from '@/components/ui/KpiCard';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import {
  IoPersonOutline,
  IoLocationOutline,
  IoHeartOutline,
  IoShieldCheckmarkOutline,
  IoAlertCircleOutline,
  IoCardOutline,
  IoCallOutline,
  IoTrashOutline,
  IoPeopleOutline,
  IoNotificationsOutline,
  IoFitnessOutline,
  IoDownloadOutline,
  IoCreateOutline,
} from 'react-icons/io5';
import { useUpdateProfile } from '@/hooks/queries/useProfileQueries';
import {
  usePatientClinicalProfile,
  useUpsertPatientClinicalProfile,
  useMyDependents,
  useAddDependent,
  useUpdateDependent,
  useDeleteDependent,
  useUpdateWearableLinks,
} from '@/hooks/queries/useEhrQueries';
import { authService } from '@/services/auth.service';
import { ehrService } from '@/services/ehr.service';
import { fhirService } from '@/services/fhir.service';
import { useUiStore } from '@/stores/uiStore';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { BLOOD_GROUPS, type BloodGroup, type EmergencyContact, type Gender, type NotificationPreferences, type PatientDependent } from '@/types';
import { type Locale, SUPPORTED_LOCALES, useI18n } from '@/lib/i18n';

interface TotpFactorSummary {
  id: string;
  friendly_name?: string;
  status: string;
}

interface PendingTotpEnrollment {
  id: string;
  qrCode: string;
  secret: string;
}

const DEFAULT_NOTIF_PREFS: NotificationPreferences = {
  sms: true,
  email: true,
  web_push: true,
  appointments: true,
  labs: true,
  refills: true,
  emergency: true,
};

const WEARABLE_METRICS = [
  { code: '8867-4', display: 'Heart rate', unit: 'beats/minute', defaultValue: '74' },
  { code: '59408-5', display: 'Oxygen saturation (SpO2)', unit: '%', defaultValue: '98' },
  { code: '8310-5', display: 'Body temperature', unit: 'Cel', defaultValue: '36.8' },
  { code: '55423-8', display: 'Daily steps', unit: 'steps', defaultValue: '6500' },
] as const;

const TIMEZONES = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'America/New_York',
] as const;

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function ProfileSettings() {
  const { t, setLocale } = useI18n();
  const profile = useAuthStore((s) => s.profile);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const toast = useUiStore((s) => s.toast);
  const updateProfile = useUpdateProfile();

  const { data: clinicalProfile } = usePatientClinicalProfile();
  const upsertClinical = useUpsertPatientClinicalProfile();
  const updateWearableLinks = useUpdateWearableLinks();

  const { data: dependents } = useMyDependents();
  const addDependent = useAddDependent();
  const updateDependent = useUpdateDependent();
  const deleteDependent = useDeleteDependent();

  const [allergiesText, setAllergiesText] = useState('');
  const [conditionsText, setConditionsText] = useState('');
  const [insProvider, setInsProvider] = useState('');
  const [insPolicyNo, setInsPolicyNo] = useState('');
  const [insPlan, setInsPlan] = useState('');
  const [insValidUntil, setInsValidUntil] = useState('');
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newContactRelation, setNewContactRelation] = useState('');

  // Family & Dependent form state
  const [editingDependentId, setEditingDependentId] = useState<string | null>(null);
  const [depName, setDepName] = useState('');
  const [depRelation, setDepRelation] = useState<PatientDependent['relation']>('child');
  const [depDob, setDepDob] = useState('');
  const [depGender, setDepGender] = useState<string>('');
  const [depBloodGroup, setDepBloodGroup] = useState<string>('');
  const [depAllergies, setDepAllergies] = useState('');
  const [depConditions, setDepConditions] = useState('');

  // Notification & Language preferences state
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIF_PREFS);
  const [preferredLanguage, setPreferredLanguage] = useState<Locale>('en');
  const [timezone, setTimezone] = useState('Asia/Dhaka');
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);

  // Wearable FHIR sync + GDPR state
  const [wearableSource, setWearableSource] = useState('Apple Watch / HealthKit');
  const [metricCode, setMetricCode] = useState<string>('8867-4');
  const [metricValue, setMetricValue] = useState('74');
  const [fhirBusy, setFhirBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState<'archive' | 'bundle' | null>(null);
  const [erasureOpen, setErasureOpen] = useState(false);
  const [erasureReason, setErasureReason] = useState('');
  const [erasureBusy, setErasureBusy] = useState(false);
  const erasureReasonId = useId();

  // State to track which form is currently submitting
  const [activeForm, setActiveForm] = useState<'personal' | 'location' | 'health' | 'safety' | 'contacts' | 'preferences' | null>(null);

  const [heightUnit, setHeightUnit] = useState<'cm' | 'm' | 'ft-in'>('cm');
  const [weightUnit, setWeightUnit] = useState<'kg' | 'lb'>('kg');

  const [mfaFactors, setMfaFactors] = useState<TotpFactorSummary[]>([]);
  const [pendingEnrollment, setPendingEnrollment] = useState<PendingTotpEnrollment | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [confirmDisableId, setConfirmDisableId] = useState<string | null>(null);

  const loadMfaFactors = useCallback(async () => {
    try {
      const { data, error } = await authService.listMfaFactors();
      if (error) return;
      const verified = (data?.totp ?? [])
        .filter((f) => f.status === 'verified')
        .map((f) => ({ id: f.id, friendly_name: f.friendly_name, status: f.status }));
      setMfaFactors(verified);
    } catch {
      // MFA query unavailable in mocked/offline sessions
    }
  }, []);

  useEffect(() => {
    void loadMfaFactors();
  }, [loadMfaFactors]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#dependents') {
      document.getElementById('dependents')?.scrollIntoView?.({ behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    if (clinicalProfile) {
      setAllergiesText((clinicalProfile.allergies ?? []).join(', '));
      setConditionsText((clinicalProfile.chronic_conditions ?? []).join(', '));
      setInsProvider(clinicalProfile.insurance?.provider ?? '');
      setInsPolicyNo(clinicalProfile.insurance?.policy_no ?? '');
      setInsPlan(clinicalProfile.insurance?.plan ?? '');
      setInsValidUntil(clinicalProfile.insurance?.valid_until ?? '');
      const savedProvider = clinicalProfile.wearable_links?.provider;
      if (typeof savedProvider === 'string' && savedProvider.trim()) {
        setWearableSource(savedProvider);
      }
    }
  }, [clinicalProfile]);

  useEffect(() => {
    setContacts(profile?.emergency_contacts ?? []);
  }, [profile?.emergency_contacts]);

  useEffect(() => {
    if (profile?.notification_preferences) {
      setNotifPrefs({ ...DEFAULT_NOTIF_PREFS, ...profile.notification_preferences });
    }
    if (profile?.preferred_language === 'en' || profile?.preferred_language === 'bn' || profile?.preferred_language === 'ar') {
      setPreferredLanguage(profile.preferred_language);
    }
    if (profile?.timezone) {
      setTimezone(profile.timezone);
    }
  }, [profile?.notification_preferences, profile?.preferred_language, profile?.timezone]);

  const handleStartMfa = async () => {
    setMfaBusy(true);
    try {
      const { data, error } = await authService.enrollTotp();
      if (error || !data) throw error ?? new Error('Unable to start 2FA enrollment');
      const rawQr = data.totp.qr_code;
      const safeQrSrc = rawQr.startsWith('data:image/svg+xml')
        ? rawQr
        : `data:image/svg+xml;utf8,${encodeURIComponent(rawQr)}`;
      setPendingEnrollment({ id: data.id, qrCode: safeQrSrc, secret: data.totp.secret });
      setTotpCode('');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to start two-factor setup');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleConfirmMfa = async () => {
    if (!pendingEnrollment || totpCode.length !== 6) return;
    setMfaBusy(true);
    try {
      const { error } = await authService.verifyEnrolledTotp(pendingEnrollment.id, totpCode);
      if (error) throw error;
      setPendingEnrollment(null);
      setTotpCode('');
      await authService.syncMfaStatus?.().catch(() => undefined);
      await Promise.all([loadMfaFactors(), refreshProfile()]);
      toast('success', 'Two-factor authentication activated');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Invalid authenticator code');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (factorId: string) => {
    setMfaBusy(true);
    try {
      const { error } = await authService.unenrollMfa(factorId);
      if (error) throw error;
      setConfirmDisableId(null);
      await authService.syncMfaStatus?.().catch(() => undefined);
      await Promise.all([loadMfaFactors(), refreshProfile()]);
      toast('success', 'Two-factor authentication disabled');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to disable two-factor authentication');
    } finally {
      setMfaBusy(false);
    }
  };

  if (!profile) return null;

  const parseCsvList = (raw: string) =>
    Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)));

  const handlePersonalSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setActiveForm('personal');
    const formData = new FormData(e.currentTarget);
    updateProfile.mutate(
      {
        full_name: formData.get('full_name') as string,
        dob: (formData.get('dob') as string) || null,
        gender: (formData.get('gender') as Gender) || null,
      },
      { onSettled: () => setActiveForm(null) },
    );
  };

  const handleLocationSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setActiveForm('location');
    const formData = new FormData(e.currentTarget);
    updateProfile.mutate(
      {
        phone: (formData.get('phone') as string) || null,
        city: (formData.get('city') as string) || null,
        address: (formData.get('address') as string) || null,
      },
      { onSettled: () => setActiveForm(null) },
    );
  };

  const handleHealthSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setActiveForm('health');
    const formData = new FormData(e.currentTarget);
    const blood_group = (formData.get('blood_group') as BloodGroup) || null;

    const wVal = parseFloat(formData.get('weight') as string);
    const wUnit = formData.get('weight_unit') as string;
    let weight_kg = null;
    if (!isNaN(wVal)) {
      weight_kg = wUnit === 'lb' ? wVal / 2.20462 : wVal;
    }

    const hUnit = formData.get('height_unit') as string;
    let height_cm = null;
    if (hUnit === 'ft-in') {
      const ft = parseFloat(formData.get('height_ft') as string) || 0;
      const inch = parseFloat(formData.get('height_in') as string) || 0;
      if (ft > 0 || inch > 0) height_cm = (ft * 12 + inch) * 2.54;
    } else {
      const hVal = parseFloat(formData.get('height') as string);
      if (!isNaN(hVal)) {
        height_cm = hUnit === 'm' ? hVal * 100 : hVal;
      }
    }

    updateProfile.mutate(
      {
        blood_group,
        weight_kg,
        height_cm,
      },
      { onSettled: () => setActiveForm(null) },
    );
  };

  const resetDependentForm = () => {
    setEditingDependentId(null);
    setDepName('');
    setDepRelation('child');
    setDepDob('');
    setDepGender('');
    setDepBloodGroup('');
    setDepAllergies('');
    setDepConditions('');
  };

  const handleDependentSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!depName.trim()) return;
    const payload = {
      full_name: depName.trim(),
      relation: depRelation,
      dob: depDob || null,
      gender: (depGender as Gender) || null,
      blood_group: (depBloodGroup as BloodGroup) || null,
      allergies: parseCsvList(depAllergies),
      chronic_conditions: parseCsvList(depConditions),
    };
    if (editingDependentId) {
      updateDependent.mutate({ id: editingDependentId, ...payload }, { onSuccess: resetDependentForm });
    } else {
      addDependent.mutate(payload, { onSuccess: resetDependentForm });
    }
  };

  const handleRequestBrowserPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window) || typeof window.Notification?.requestPermission !== 'function') {
      const msg = 'Browser push notifications are not supported in this browser or context.';
      setPushStatusMsg(msg);
      toast('error', msg);
      return;
    }
    try {
      const permission = await window.Notification.requestPermission();
      if (permission === 'granted') {
        setNotifPrefs((prev) => ({ ...prev, web_push: true }));
        setPushStatusMsg('Browser push notifications enabled.');
        toast('success', 'Browser push notifications enabled');
      } else {
        setNotifPrefs((prev) => ({ ...prev, web_push: false }));
        setPushStatusMsg(`Browser notification permission is ${permission}.`);
      }
    } catch {
      setPushStatusMsg('Unable to request browser notification permission.');
    }
  };

  const handlePreferencesSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActiveForm('preferences');
    setLocale(preferredLanguage);
    updateProfile.mutate(
      {
        notification_preferences: notifPrefs,
        preferred_language: preferredLanguage,
        timezone,
      },
      { onSettled: () => setActiveForm(null) },
    );
  };

  const handleSyncFhirObservation = async (e: FormEvent) => {
    e.preventDefault();
    const numeric = Number.parseFloat(metricValue);
    if (!Number.isFinite(numeric)) {
      toast('error', 'Enter a valid numeric measurement value');
      return;
    }
    const metric = WEARABLE_METRICS.find((m) => m.code === metricCode) ?? WEARABLE_METRICS[0];
    setFhirBusy(true);
    try {
      await fhirService.ingestObservation({
        patientId: profile.id,
        code: metric.code,
        display: metric.display,
        value: numeric,
        unit: metric.unit,
      });
      await updateWearableLinks.mutateAsync({
        ...(clinicalProfile?.wearable_links ?? {}),
        provider: wearableSource.trim() || 'Connected Wearable',
        connected: true,
        last_synced_at: new Date().toISOString(),
        last_observation: { code: metric.code, display: metric.display, value: numeric, unit: metric.unit },
      });
      toast('success', `Synced ${metric.display} (${numeric} ${metric.unit}) via FHIR`);
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to sync FHIR observation');
    } finally {
      setFhirBusy(false);
    }
  };

  const handleDownloadHealthArchive = async () => {
    setExportBusy('archive');
    try {
      const archive = await ehrService.exportPersonalHealthData();
      downloadJsonFile(`medsphere-health-archive-${profile.digital_health_id}.json`, archive);
      toast('success', 'Personal health archive downloaded');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to export personal health archive');
    } finally {
      setExportBusy(null);
    }
  };

  const handleExportFhirBundle = async () => {
    setExportBusy('bundle');
    try {
      const bundle = await fhirService.exportBundle();
      downloadJsonFile(`medsphere-fhir-bundle-${profile.digital_health_id}.json`, bundle);
      toast('success', 'FHIR Bundle ($everything) exported');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to export FHIR Bundle');
    } finally {
      setExportBusy(null);
    }
  };

  const handleConfirmErasure = async () => {
    setErasureBusy(true);
    try {
      await ehrService.requestAccountErasure(erasureReason);
      setErasureOpen(false);
      setErasureReason('');
      toast('success', 'GDPR account erasure request logged for compliance review');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to submit account erasure request');
    } finally {
      setErasureBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl pb-10">
      <PageHeader title={t('profile.title')} subtitle={t('profile.subtitle')} />

      <div className="grid gap-6 md:grid-cols-3">
        <div className="md:col-span-2 space-y-6">
          <Card className="p-6">
            <div className="flex items-center gap-3 mb-6">
              <IoPersonOutline className="h-6 w-6 text-brand-600" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Personal Information</h2>
            </div>

            <form onSubmit={handlePersonalSubmit}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="full_name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Full Name</label>
                  <input required type="text" id="full_name" name="full_name" defaultValue={profile.full_name} className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white" />
                </div>
                <div>
                  <label htmlFor="digital_health_id" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Digital Health ID</label>
                  <input id="digital_health_id" type="text" defaultValue={profile.digital_health_id || 'Not assigned'} disabled className="mt-1 block w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:border-white/5 dark:bg-surface-dark-muted" />
                </div>
                <div>
                  <label htmlFor="dob" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Date of Birth</label>
                  <input type="date" id="dob" name="dob" defaultValue={profile.dob || ''} className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white" />
                </div>
                <div>
                  <Select id="gender" label="Gender" name="gender" defaultValue={profile.gender || ''}>
                    <option value="">Select gender</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </Select>
                </div>
              </div>

              <div className="mt-6 flex justify-end">
                <Button type="submit" loading={activeForm === 'personal'}>Save Changes</Button>
              </div>
            </form>
          </Card>

          <Card className="p-6">
            <div className="flex items-center gap-3 mb-6">
              <IoLocationOutline className="h-6 w-6 text-brand-600" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Contact &amp; Location</h2>
            </div>

            <form onSubmit={handleLocationSubmit}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="phone" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Phone Number</label>
                  <input type="tel" id="phone" name="phone" defaultValue={profile.phone || ''} className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white" />
                </div>
                <div>
                  <label htmlFor="city" className="block text-sm font-medium text-slate-700 dark:text-slate-300">City</label>
                  <input type="text" id="city" name="city" defaultValue={profile.city || ''} className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white" />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="address" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Address</label>
                  <textarea id="address" name="address" defaultValue={profile.address || ''} rows={3} className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white" />
                </div>
              </div>

              <div className="mt-6 flex justify-end">
                <Button type="submit" loading={activeForm === 'location'}>Save Location</Button>
              </div>
            </form>
          </Card>

          <Card className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <IoAlertCircleOutline className="h-6 w-6 text-rose-500" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Clinical Safety &amp; Allergies</h2>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              Shared with your treating doctors during clinical encounters and checked against prescribed medicines.
            </p>
            <div className="space-y-4">
              <div>
                <label htmlFor="allergies_input" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Drug / Food Allergies (comma-separated)
                </label>
                <input
                  id="allergies_input"
                  type="text"
                  value={allergiesText}
                  onChange={(e) => setAllergiesText(e.target.value)}
                  placeholder="e.g. Penicillin, Sulfa, Peanuts"
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="conditions_input" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Chronic Conditions (comma-separated)
                </label>
                <input
                  id="conditions_input"
                  type="text"
                  value={conditionsText}
                  onChange={(e) => setConditionsText(e.target.value)}
                  placeholder="e.g. Hypertension, Type 2 Diabetes, Asthma"
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                />
              </div>
              <div className="border-t border-slate-100 pt-4 dark:border-white/10">
                <div className="flex items-center gap-2 mb-3">
                  <IoCardOutline className="h-5 w-5 text-brand-600" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Health Insurance Policy</h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={insProvider}
                    onChange={(e) => setInsProvider(e.target.value)}
                    placeholder="Insurer / payer name"
                    aria-label="Insurance provider"
                    className="block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 dark:border-white/10 dark:text-white"
                  />
                  <input
                    type="text"
                    value={insPolicyNo}
                    onChange={(e) => setInsPolicyNo(e.target.value)}
                    placeholder="Policy / member ID"
                    aria-label="Policy number"
                    className="block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 dark:border-white/10 dark:text-white"
                  />
                  <input
                    type="text"
                    value={insPlan}
                    onChange={(e) => setInsPlan(e.target.value)}
                    placeholder="Plan tier (e.g. Family Gold)"
                    aria-label="Insurance plan"
                    className="block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 dark:border-white/10 dark:text-white"
                  />
                  <input
                    type="date"
                    value={insValidUntil}
                    onChange={(e) => setInsValidUntil(e.target.value)}
                    aria-label="Policy valid until"
                    className="block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 dark:border-white/10 dark:text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  loading={upsertClinical.isPending}
                  onClick={() => {
                    upsertClinical.mutate({
                      allergies: parseCsvList(allergiesText),
                      chronic_conditions: parseCsvList(conditionsText),
                      insurance: {
                        provider: insProvider.trim() || undefined,
                        policy_no: insPolicyNo.trim() || undefined,
                        plan: insPlan.trim() || undefined,
                        valid_until: insValidUntil || undefined,
                      },
                    });
                  }}
                >
                  Save Safety &amp; Insurance
                </Button>
              </div>
            </div>
          </Card>

          {/* Family & Dependent Profiles (patient_dependents CRUD) */}
          <Card id="dependents" className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <IoPeopleOutline className="h-6 w-6 text-brand-600" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t('profile.dependentsTitle')}</h2>
                <p className="text-xs text-slate-500">Manage dependent care profiles for family appointment bookings.</p>
              </div>
            </div>

            <div className="space-y-2.5 mb-5">
              {(dependents ?? []).length === 0 ? (
                <p className="text-sm text-slate-500">No family dependents added yet.</p>
              ) : (
                (dependents ?? []).map((dep) => (
                  <div key={dep.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-white/10">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{dep.full_name}</span>
                        <Badge tone="brand" className="capitalize">{dep.relation}</Badge>
                        {dep.blood_group && <Badge tone="neutral">{dep.blood_group}</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {dep.dob ? `DOB ${dep.dob}` : 'DOB not set'}
                        {dep.gender ? ` · ${dep.gender}` : ''}
                        {dep.allergies?.length ? ` · Allergies: ${dep.allergies.join(', ')}` : ''}
                        {dep.chronic_conditions?.length ? ` · Conditions: ${dep.chronic_conditions.join(', ')}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Edit dependent ${dep.full_name}`}
                        onClick={() => {
                          setEditingDependentId(dep.id);
                          setDepName(dep.full_name);
                          setDepRelation(dep.relation);
                          setDepDob(dep.dob ?? '');
                          setDepGender(dep.gender ?? '');
                          setDepBloodGroup(dep.blood_group ?? '');
                          setDepAllergies((dep.allergies ?? []).join(', '));
                          setDepConditions((dep.chronic_conditions ?? []).join(', '));
                        }}
                      >
                        <IoCreateOutline className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove dependent ${dep.full_name}`}
                        className="text-rose-600"
                        disabled={deleteDependent.isPending}
                        onClick={() => deleteDependent.mutate(dep.id)}
                      >
                        <IoTrashOutline className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleDependentSubmit} className="space-y-3 border-t border-slate-100 pt-4 dark:border-white/10">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Dependent Full Name"
                  required
                  value={depName}
                  onChange={(e) => setDepName(e.target.value)}
                  placeholder="e.g. Ayaan Rahman"
                />
                <Select
                  label="Relation"
                  value={depRelation}
                  onChange={(e) => setDepRelation(e.target.value as PatientDependent['relation'])}
                >
                  <option value="child">Child</option>
                  <option value="parent">Parent</option>
                  <option value="spouse">Spouse</option>
                  <option value="ward">Ward</option>
                  <option value="other">Other</option>
                </Select>
                <Input
                  label="Dependent Date of Birth"
                  type="date"
                  value={depDob}
                  onChange={(e) => setDepDob(e.target.value)}
                />
                <Select
                  label="Dependent Gender"
                  value={depGender}
                  onChange={(e) => setDepGender(e.target.value)}
                >
                  <option value="">Unspecified</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </Select>
                <Select
                  label="Dependent Blood Group"
                  value={depBloodGroup}
                  onChange={(e) => setDepBloodGroup(e.target.value)}
                >
                  <option value="">Unknown</option>
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </Select>
                <Input
                  label="Dependent Allergies (comma-separated)"
                  value={depAllergies}
                  onChange={(e) => setDepAllergies(e.target.value)}
                  placeholder="e.g. Peanuts"
                />
                <div className="sm:col-span-2">
                  <Input
                    label="Dependent Chronic Conditions (comma-separated)"
                    value={depConditions}
                    onChange={(e) => setDepConditions(e.target.value)}
                    placeholder="e.g. Asthma"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                {editingDependentId && (
                  <Button type="button" variant="ghost" onClick={resetDependentForm}>Cancel Edit</Button>
                )}
                <Button
                  type="submit"
                  loading={addDependent.isPending || updateDependent.isPending}
                  disabled={!depName.trim()}
                >
                  {editingDependentId ? 'Update Dependent' : 'Add Dependent'}
                </Button>
              </div>
            </form>
          </Card>

          {/* Notification Channels & Language Preferences */}
          <Card className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <IoNotificationsOutline className="h-6 w-6 text-brand-600" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t('profile.notificationsTitle')}</h2>
                <p className="text-xs text-slate-500">Choose alert channels, topic categories, interface language, and timezone.</p>
              </div>
            </div>

            <form onSubmit={handlePreferencesSubmit} className="space-y-4">
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-slate-600 dark:text-slate-300">Delivery Channels</legend>
                <div className="flex flex-wrap gap-4">
                  {([
                    ['sms', 'SMS Alerts'],
                    ['email', 'Email Notifications'],
                    ['web_push', 'Web Push Notifications'],
                  ] as const).map(([key, label]) => {
                    const cid = `notif-channel-${key}`;
                    return (
                      <div key={key} className="flex items-center gap-2">
                        <input
                          id={cid}
                          type="checkbox"
                          checked={notifPrefs[key]}
                          onChange={(e) => setNotifPrefs((prev) => ({ ...prev, [key]: e.target.checked }))}
                        />
                        <label htmlFor={cid} className="text-sm text-slate-700 dark:text-slate-200">{label}</label>
                      </div>
                    );
                  })}
                </div>
              </fieldset>

              <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 dark:bg-white/5">
                <Button type="button" size="sm" variant="secondary" onClick={() => void handleRequestBrowserPush()}>
                  Enable Browser Push
                </Button>
                <span className="text-xs text-slate-600 dark:text-slate-300" role="status">
                  {pushStatusMsg ??
                    (typeof window !== 'undefined' && 'Notification' in window
                      ? `Browser permission: ${window.Notification.permission}`
                      : 'Browser push notifications are not supported in this environment.')}
                </span>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-slate-600 dark:text-slate-300">Care Alert Categories</legend>
                <div className="flex flex-wrap gap-4">
                  {([
                    ['appointments', 'Appointments'],
                    ['labs', 'Lab Reports'],
                    ['refills', 'Prescription Refills'],
                    ['emergency', 'Emergency Alerts'],
                  ] as const).map(([key, label]) => {
                    const cid = `notif-topic-${key}`;
                    return (
                      <div key={key} className="flex items-center gap-2">
                        <input
                          id={cid}
                          type="checkbox"
                          checked={notifPrefs[key]}
                          onChange={(e) => setNotifPrefs((prev) => ({ ...prev, [key]: e.target.checked }))}
                        />
                        <label htmlFor={cid} className="text-sm text-slate-700 dark:text-slate-200">{label}</label>
                      </div>
                    );
                  })}
                </div>
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label="Preferred Language"
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value as Locale)}
                >
                  {SUPPORTED_LOCALES.map((loc) => (
                    <option key={loc.code} value={loc.code}>
                      {loc.label} ({loc.nativeLabel})
                    </option>
                  ))}
                </Select>
                <Select
                  label="Timezone"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>{tz}</option>
                  ))}
                </Select>
              </div>

              <div className="flex justify-end">
                <Button type="submit" loading={activeForm === 'preferences'}>
                  Save Preferences
                </Button>
              </div>
            </form>
          </Card>

          {/* Wearable & FHIR Sync + GDPR Privacy Controls */}
          <Card className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <IoFitnessOutline className="h-6 w-6 text-brand-600" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t('profile.wearableGdprTitle')}</h2>
                <p className="text-xs text-slate-500">Sync wearable FHIR R4 observations, download your JSON/FHIR archive, or request GDPR erasure.</p>
              </div>
            </div>

            <form onSubmit={(e) => void handleSyncFhirObservation(e)} className="space-y-3 pb-5 border-b border-slate-100 dark:border-white/10">
              <div className="grid gap-3 sm:grid-cols-3">
                <Input
                  label="Wearable Device / Source"
                  value={wearableSource}
                  onChange={(e) => setWearableSource(e.target.value)}
                  placeholder="Apple Watch / Fitbit"
                />
                <Select
                  label="Vital / Observation Type"
                  value={metricCode}
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    setMetricCode(nextCode);
                    const found = WEARABLE_METRICS.find((m) => m.code === nextCode);
                    if (found) setMetricValue(found.defaultValue);
                  }}
                >
                  {WEARABLE_METRICS.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.display} ({m.unit})
                    </option>
                  ))}
                </Select>
                <Input
                  label="Measurement Value"
                  type="number"
                  step="any"
                  required
                  value={metricValue}
                  onChange={(e) => setMetricValue(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500">
                  {clinicalProfile?.wearable_links?.connected
                    ? `Linked: ${String(clinicalProfile.wearable_links.provider ?? 'Wearable')}`
                    : 'Not yet linked to a wearable stream'}
                </p>
                <Button type="submit" loading={fhirBusy}>
                  {t('profile.syncFhir')}
                </Button>
              </div>
            </form>

            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                type="button"
                variant="secondary"
                loading={exportBusy === 'archive'}
                onClick={() => void handleDownloadHealthArchive()}
              >
                <IoDownloadOutline className="h-4 w-4" />
                {t('profile.downloadArchive')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                loading={exportBusy === 'bundle'}
                onClick={() => void handleExportFhirBundle()}
              >
                <IoDownloadOutline className="h-4 w-4" />
                {t('profile.exportFhirBundle')}
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => setErasureOpen(true)}
              >
                {t('profile.requestErasure')}
              </Button>
            </div>
          </Card>

          <Card className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <IoCallOutline className="h-6 w-6 text-brand-600" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Emergency Contacts</h2>
            </div>
            <div className="space-y-3">
              {contacts.map((c, idx) => (
                <div key={`${c.phone}-${idx}`} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-white/10">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-white">{c.name} <span className="text-xs text-slate-400">({c.relation})</span></p>
                    <p className="text-xs text-slate-500">{c.phone}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove emergency contact ${c.name}`}
                    className="text-rose-600"
                    onClick={() => {
                      const next = contacts.filter((_, i) => i !== idx);
                      setContacts(next);
                      updateProfile.mutate({ emergency_contacts: next });
                    }}
                  >
                    <IoTrashOutline className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <div className="grid gap-2 sm:grid-cols-3 pt-1">
                <input
                  type="text"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  placeholder="Contact name"
                  aria-label="Emergency contact name"
                  className="rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-white/10"
                />
                <input
                  type="tel"
                  value={newContactPhone}
                  onChange={(e) => setNewContactPhone(e.target.value)}
                  placeholder="Phone number"
                  aria-label="Emergency contact phone"
                  className="rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-white/10"
                />
                <input
                  type="text"
                  value={newContactRelation}
                  onChange={(e) => setNewContactRelation(e.target.value)}
                  placeholder="Relation (e.g. Spouse)"
                  aria-label="Emergency contact relation"
                  className="rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-white/10"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!newContactName.trim() || !newContactPhone.trim()}
                  loading={activeForm === 'contacts'}
                  onClick={() => {
                    const next = [
                      ...contacts,
                      {
                        name: newContactName.trim(),
                        phone: newContactPhone.trim(),
                        relation: newContactRelation.trim() || 'Family',
                      },
                    ];
                    setActiveForm('contacts');
                    setContacts(next);
                    setNewContactName('');
                    setNewContactPhone('');
                    setNewContactRelation('');
                    updateProfile.mutate({ emergency_contacts: next }, { onSettled: () => setActiveForm(null) });
                  }}
                >
                  Add Contact
                </Button>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-6">
            <div className="flex items-center gap-3 mb-6">
              <IoHeartOutline className="h-6 w-6 text-brand-600" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Health Info</h2>
            </div>

            <form onSubmit={handleHealthSubmit}>
              <div className="space-y-4">
                <div>
                  <Select id="blood_group" label="Blood Group" name="blood_group" defaultValue={profile.blood_group || ''}>
                    <option value="">Unknown</option>
                    <option value="A+">A+</option>
                    <option value="A-">A-</option>
                    <option value="B+">B+</option>
                    <option value="B-">B-</option>
                    <option value="AB+">AB+</option>
                    <option value="AB-">AB-</option>
                    <option value="O+">O+</option>
                    <option value="O-">O-</option>
                  </Select>
                </div>

                <div>
                  <label htmlFor="health_weight" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Weight</label>
                  <div className="mt-1 flex rounded-xl shadow-sm">
                    <input
                      id="health_weight"
                      type="number"
                      name="weight"
                      step="0.1"
                      defaultValue={profile.weight_kg ? (weightUnit === 'lb' ? (profile.weight_kg * 2.20462).toFixed(1) : profile.weight_kg) : ''}
                      className="block w-full min-w-0 flex-1 rounded-none rounded-l-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                      placeholder="e.g. 70"
                    />
                    <select
                      aria-label="Weight unit"
                      name="weight_unit"
                      value={weightUnit}
                      onChange={(e) => setWeightUnit(e.target.value as 'kg' | 'lb')}
                      className="inline-flex items-center rounded-none rounded-r-xl border border-l-0 border-slate-300 bg-slate-50 px-3 text-sm text-slate-500 dark:border-white/10 dark:bg-surface-dark-muted dark:text-slate-400"
                    >
                      <option value="kg">kg</option>
                      <option value="lb">lb</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="health_height" className="block text-sm font-medium text-slate-700 dark:text-slate-300">Height</label>
                  <div className="mt-1 flex rounded-xl shadow-sm">
                    {heightUnit === 'ft-in' ? (
                      <>
                        <input
                          id="health_height"
                          aria-label="Height in feet"
                          type="number"
                          name="height_ft"
                          step="1"
                          defaultValue={profile.height_cm ? Math.floor((profile.height_cm / 2.54) / 12) : ''}
                          className="block w-full min-w-0 flex-1 rounded-none rounded-l-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                          placeholder="ft"
                        />
                        <input
                          aria-label="Height in inches"
                          type="number"
                          name="height_in"
                          step="0.1"
                          defaultValue={profile.height_cm ? Math.round((profile.height_cm / 2.54) % 12) : ''}
                          className="block w-full min-w-0 flex-1 rounded-none border border-l-0 border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                          placeholder="in"
                        />
                      </>
                    ) : (
                      <input
                        id="health_height"
                        type="number"
                        name="height"
                        step="0.1"
                        defaultValue={profile.height_cm ? (heightUnit === 'm' ? (profile.height_cm / 100).toFixed(2) : profile.height_cm) : ''}
                        className="block w-full min-w-0 flex-1 rounded-none rounded-l-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                        placeholder={heightUnit === 'cm' ? 'e.g. 175' : 'e.g. 1.75'}
                      />
                    )}
                    <select
                      aria-label="Height unit"
                      name="height_unit"
                      value={heightUnit}
                      onChange={(e) => setHeightUnit(e.target.value as 'cm' | 'm' | 'ft-in')}
                      className="inline-flex items-center rounded-none rounded-r-xl border border-l-0 border-slate-300 bg-slate-50 px-3 text-sm text-slate-500 dark:border-white/10 dark:bg-surface-dark-muted dark:text-slate-400"
                    >
                      <option value="cm">cm</option>
                      <option value="m">m</option>
                      <option value="ft-in">ft-in</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex justify-end">
                <Button type="submit" loading={activeForm === 'health'}>Save Health Info</Button>
              </div>
            </form>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-3">
                <IoShieldCheckmarkOutline className="h-6 w-6 text-brand-600" />
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Two-Factor Authentication</h2>
              </div>
              <Badge tone={mfaFactors.length > 0 ? 'success' : 'neutral'}>
                {mfaFactors.length > 0 ? 'Enabled' : 'Not enrolled'}
              </Badge>
            </div>
            <p className="text-sm text-slate-500 mb-4">
              Protect your account with a TOTP authenticator app for clinical and administrative access.
            </p>

            {pendingEnrollment ? (
              <div className="space-y-4">
                <div className="flex justify-center">
                  <img
                    src={pendingEnrollment.qrCode}
                    alt="Authenticator QR code"
                    className="h-40 w-40 rounded-xl border border-slate-200 bg-white p-2"
                  />
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1">Manual setup key</p>
                  <code className="block rounded-lg bg-slate-100 px-3 py-2 text-xs break-all dark:bg-white/10">
                    {pendingEnrollment.secret}
                  </code>
                </div>
                <div>
                  <label htmlFor="totp-verify" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    6-digit verification code
                  </label>
                  <input
                    id="totp-verify"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-brand-500 dark:border-white/10 dark:text-white"
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setPendingEnrollment(null);
                      setTotpCode('');
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    loading={mfaBusy}
                    disabled={totpCode.length !== 6}
                    onClick={() => void handleConfirmMfa()}
                  >
                    Verify &amp; activate
                  </Button>
                </div>
              </div>
            ) : mfaFactors.length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Active factor: <strong>{mfaFactors[0]?.friendly_name || 'Authenticator App'}</strong>
                </p>
                {confirmDisableId === mfaFactors[0]?.id ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmDisableId(null)}
                    >
                      Keep 2FA
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={mfaBusy}
                      onClick={() => mfaFactors[0] && void handleDisableMfa(mfaFactors[0].id)}
                    >
                      Confirm disable
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => mfaFactors[0] && setConfirmDisableId(mfaFactors[0].id)}
                  >
                    Disable 2FA
                  </Button>
                )}
              </div>
            ) : (
              <Button
                type="button"
                className="w-full"
                loading={mfaBusy}
                onClick={() => void handleStartMfa()}
              >
                Enable two-factor authentication
              </Button>
            )}
          </Card>
        </div>
      </div>

      {/* GDPR Account Erasure Confirmation Modal */}
      <Modal
        open={erasureOpen}
        onClose={() => setErasureOpen(false)}
        title="Confirm Account Erasure Request"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Submitting an erasure request logs an audited GDPR review ticket for compliance administrators while preserving legally mandated clinical retention logs.
          </p>
          <div>
            <label htmlFor={erasureReasonId} className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Reason for Erasure (Optional)
            </label>
            <textarea
              id={erasureReasonId}
              rows={3}
              value={erasureReason}
              onChange={(e) => setErasureReason(e.target.value)}
              placeholder="Optional explanation for privacy compliance review..."
              className="w-full rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setErasureOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={erasureBusy}
              onClick={() => void handleConfirmErasure()}
            >
              Submit Erasure Request
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
