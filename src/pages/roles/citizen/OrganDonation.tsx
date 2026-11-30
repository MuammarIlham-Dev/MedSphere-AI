import React, { useState, useEffect } from 'react';
import { useOrganDonorProfile, useRegisterDonor, useWithdrawOrganConsent } from '@/hooks/queries/useOrganQueries';
import { organService } from '@/services/organ.service';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
import { BloodGroup, OrganType } from '@/types';
import { Heart, FileText, ShieldAlert, Upload } from 'lucide-react';
import { PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { Badge } from '@/components/ui/Badge';
import { HlaAlleleInput } from '@/components/organ/OrganVisuals';

const AVAILABLE_ORGANS: { id: OrganType; label: string }[] = [
  { id: 'heart', label: 'Heart' },
  { id: 'kidney', label: 'Kidneys' },
  { id: 'liver', label: 'Liver' },
  { id: 'lung', label: 'Lungs' },
  { id: 'pancreas', label: 'Pancreas' },
  { id: 'cornea', label: 'Corneas' },
  { id: 'bone_marrow', label: 'Bone Marrow' },
];

export default function OrganDonation() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const { data: donorProfile, isLoading } = useOrganDonorProfile();
  const { mutate: register, isPending: isRegistering } = useRegisterDonor();
  const { mutate: withdraw, isPending: isWithdrawing } = useWithdrawOrganConsent();

  const [bloodGroup, setBloodGroup] = useState<BloodGroup | ''>('');
  const [selectedOrgans, setSelectedOrgans] = useState<OrganType[]>([]);
  const [hlaAlleles, setHlaAlleles] = useState<string[]>([]);
  const [medicalEligibility, setMedicalEligibility] = useState('No known contraindications; cleared for registry evaluation');
  const [consentFile, setConsentFile] = useState<File | null>(null);
  const [uploadingConsent, setUploadingConsent] = useState(false);
  const [hasConsent, setHasConsent] = useState(false);

  useEffect(() => {
    if (donorProfile) {
      setBloodGroup(donorProfile.blood_group);
      setSelectedOrgans(donorProfile.organs || []);
      setHlaAlleles(Array.isArray(donorProfile.hla) ? donorProfile.hla : []);
      if (donorProfile.medical_eligibility) setMedicalEligibility(donorProfile.medical_eligibility);
      setHasConsent(donorProfile.consent === 'granted' || donorProfile.consent === 'pending');
    } else if (profile?.blood_group) {
      setBloodGroup(profile.blood_group);
    }
  }, [donorProfile, profile]);

  const toggleOrgan = (organ: OrganType) => {
    setSelectedOrgans((prev) =>
      prev.includes(organ) ? prev.filter((o) => o !== organ) : [...prev, organ],
    );
  };

  const selectAllOrgans = () => {
    setSelectedOrgans(AVAILABLE_ORGANS.map((o) => o.id));
  };

  const hasConsentDocument = Boolean(consentFile || donorProfile?.consent_file_id);
  const hasMedicalEligibility = medicalEligibility.trim().length > 0;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bloodGroup || selectedOrgans.length === 0 || !hasConsent) return;
    if (!hasMedicalEligibility) {
      toast('error', 'Medical eligibility declaration is required for organ matching');
      return;
    }
    if (!hasConsentDocument) {
      toast('error', 'Upload a signed consent document (PDF, JPG, or PNG) so the registry can verify your pledge for matching');
      return;
    }

    let consentFileId: string | undefined = donorProfile?.consent_file_id ?? undefined;
    if (consentFile) {
      try {
        setUploadingConsent(true);
        consentFileId = await organService.uploadConsentDocument(consentFile);
      } catch (err) {
        setUploadingConsent(false);
        toast('error', err instanceof Error ? err.message : 'Consent document upload failed');
        return;
      }
      setUploadingConsent(false);
    }

    register({
      blood_group: bloodGroup as BloodGroup,
      organs: selectedOrgans,
      hla: hlaAlleles,
      city: profile?.city ?? undefined,
      medical_eligibility: medicalEligibility.trim(),
      consent_file_id: consentFileId,
    });
  };

  if (isLoading) return <div className="p-8 text-center text-slate-400">Loading donor profile...</div>;

  const isActiveDonor = donorProfile && donorProfile.status === 'active' && donorProfile.consent !== 'withdrawn';

  return (
    <PageTransition>
      <div className="max-w-4xl mx-auto space-y-6 p-6">
        <PageHeader
          title="Organ Donation Registry"
          subtitle="Pledge to save lives by becoming a registered organ donor."
        />

        {isActiveDonor ? (
          <div className="bg-emerald-900/20 border border-emerald-500/30 rounded-xl p-8 relative overflow-hidden">
            <div className="absolute -right-10 -top-10 opacity-10">
              <Heart className="w-64 h-64 text-emerald-500" />
            </div>

            <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div>
                <div className="flex items-center gap-3 mb-2">
                  {donorProfile?.consent === 'pending' ? (
                    <Badge tone="warning">Pending Verification</Badge>
                  ) : (
                    <Badge tone="success">Registered Donor</Badge>
                  )}
                  <span className="text-sm text-slate-400">ID: {donorProfile?.id.split('-')[0]?.toUpperCase()}</span>
                </div>
                <h2 className="text-3xl font-bold text-slate-100">{profile?.full_name ?? 'User'}</h2>
                <p className="text-emerald-400 font-medium mt-1">Blood Group: {donorProfile?.blood_group}</p>

                <div className="mt-6 space-y-2">
                  <p className="text-sm text-slate-400">Pledged Organs:</p>
                  <div className="flex flex-wrap gap-2">
                    {donorProfile?.organs.map((o) => (
                      <span key={o} className="px-3 py-1 bg-slate-800 text-slate-300 text-sm rounded-full border border-slate-700 capitalize">
                        {o.replace('_', ' ')}
                      </span>
                    ))}
                  </div>
                  <p className="pt-2 text-xs text-slate-400">
                    HLA typing: {donorProfile?.hla?.length ? donorProfile.hla.join(', ') : 'Not typed'} ·{' '}
                    {donorProfile?.consent_file_id ? 'Signed consent document on file' : 'Signed consent document missing (required before matching)'}
                  </p>
                </div>
              </div>

              <div className="bg-slate-900/80 p-5 rounded-xl border border-slate-700 w-full md:w-64">
                <div className="flex items-center gap-2 mb-3 text-amber-400">
                  <ShieldAlert className="w-5 h-5" />
                  <span className="font-semibold text-sm">Manage Consent</span>
                </div>
                <p className="text-xs text-slate-400 mb-4">
                  You can update your pledge or withdraw your consent at any time. Withdrawal removes you from the active matching pool immediately.
                </p>
                <Button
                  variant="danger"
                  size="sm"
                  className="w-full"
                  loading={isWithdrawing}
                  onClick={() => donorProfile && withdraw(donorProfile.id)}
                >
                  Withdraw Consent
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-surface border border-slate-200 dark:bg-surface-dark-soft dark:border-white/10 rounded-xl overflow-hidden shadow-card">
            <div className="p-6 bg-slate-50 border-b border-slate-200 dark:bg-surface-dark-muted/60 dark:border-white/10 flex items-center gap-4">
              <div className="p-3 bg-rose-500/10 rounded-full">
                <Heart className="w-8 h-8 text-rose-500" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Register as an Organ Donor</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">One donor can save up to 8 lives.</p>
              </div>
            </div>

            <form onSubmit={(e) => void handleRegister(e)} className="p-6 space-y-8">
              <div className="grid md:grid-cols-2 gap-6">
                <div>
                  <Select
                    label="Blood Group"
                    required
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}
                  >
                    <option value="">Select Blood Group</option>
                    {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                      <option key={bg} value={bg}>{bg}</option>
                    ))}
                  </Select>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-surface-dark-muted dark:border-white/10 p-4">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Verification status</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Your pledge remains pending until the authorized registry process reviews it.</p>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-4">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">Select Organs to Donate</label>
                  <button type="button" onClick={selectAllOrgans} className="text-sm text-brand-600 dark:text-brand-400 hover:underline">
                    Select All
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {AVAILABLE_ORGANS.map((organ) => (
                    <button
                      key={organ.id}
                      type="button"
                      onClick={() => toggleOrgan(organ.id)}
                      className={`p-3 rounded-lg border text-sm font-medium transition-all ${
                        selectedOrgans.includes(organ.id)
                          ? 'bg-brand-500/15 border-brand-500 text-brand-700 dark:text-brand-300'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400 dark:bg-surface-dark-muted dark:border-white/10 dark:text-slate-300 dark:hover:border-white/25'
                      }`}
                    >
                      {organ.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-6">
                <div>
                  <label htmlFor="citizen-med-eligibility" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Medical Eligibility Declaration <span className="text-rose-500" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="citizen-med-eligibility"
                    type="text"
                    required
                    value={medicalEligibility}
                    onChange={(e) => setMedicalEligibility(e.target.value)}
                    placeholder="Medical history / eligibility summary"
                    className="w-full rounded-lg border border-slate-300 bg-surface p-3 text-sm text-slate-900 dark:border-white/15 dark:bg-surface-dark-muted dark:text-slate-200"
                  />
                </div>
                <div>
                  <label htmlFor="citizen-consent-file" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
                    <Upload className="w-4 h-4 text-slate-400" /> Signed Consent Document (PDF/JPG/PNG, required for matching)
                  </label>
                  <input
                    id="citizen-consent-file"
                    type="file"
                    required={!donorProfile?.consent_file_id}
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    onChange={(e) => setConsentFile(e.target.files?.[0] ?? null)}
                    className="w-full rounded-lg border border-slate-300 bg-surface p-2 text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700 dark:border-white/15 dark:bg-surface-dark-muted dark:text-slate-300 dark:file:bg-brand-950 dark:file:text-brand-300"
                  />
                  {!hasConsentDocument && (
                    <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                      A signed consent file and medical eligibility declaration are required before the organ registry can activate your pledge for compatibility matching.
                    </p>
                  )}
                </div>
              </div>

              <HlaAlleleInput
                id="citizen-hla-alleles"
                value={hlaAlleles}
                onChange={setHlaAlleles}
                label="HLA Tissue Typing Alleles (optional)"
              />

              <div className="bg-slate-50 dark:bg-surface-dark-muted/60 p-5 rounded-lg border border-slate-200 dark:border-white/10">
                <h3 className="font-medium text-slate-900 dark:text-slate-200 flex items-center gap-2 mb-3">
                  <FileText className="w-4 h-4 text-slate-400" />
                  Legal Consent
                </h3>
                <label className="flex items-start gap-3 cursor-pointer group">
                  <div className="flex-shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      required
                      checked={hasConsent}
                      onChange={(e) => setHasConsent(e.target.checked)}
                      className="w-5 h-5 rounded border-slate-300 dark:border-slate-600 text-brand-600 focus:ring-brand-500"
                    />
                  </div>
                  <span className="text-sm text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-slate-200 transition-colors">
                    I voluntarily submit this organ-donation pledge with my signed consent document and medical eligibility declaration for registry verification. I understand that submitting this form keeps my pledge pending until an authorized organ-registry coordinator verifies my documentation and grants consent to enter the matching pool.
                  </span>
                </label>
              </div>

              <div className="flex justify-end pt-4">
                <Button
                  type="submit"
                  size="lg"
                  loading={isRegistering || uploadingConsent}
                  disabled={!bloodGroup || selectedOrgans.length === 0 || !hasConsent || !hasConsentDocument || !hasMedicalEligibility}
                >
                  Confirm Organ Donation Pledge
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
