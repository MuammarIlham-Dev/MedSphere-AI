import { useState, type FormEvent } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { IoCloudUploadOutline } from 'react-icons/io5';
import { useUploadPatientDocument } from '@/hooks/queries/useEhrQueries';
import type { MedicalRecord } from '@/types';

export function DocumentVaultCard() {
  const uploadDoc = useUploadPatientDocument();
  const [title, setTitle] = useState('');
  const [recordType, setRecordType] = useState<MedicalRecord['type']>('imaging');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!file || title.trim().length < 2) return;
    uploadDoc.mutate(
      { file, recordType, title: title.trim(), notes },
      {
        onSuccess: () => {
          setTitle('');
          setNotes('');
          setFile(null);
        },
      },
    );
  };

  return (
    <Card className="p-5">
      <div className="flex items-center gap-3 border-b border-slate-100 pb-4 dark:border-white/5">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-100 text-brand-600 dark:bg-brand-900/30 dark:text-brand-400">
          <IoCloudUploadOutline className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-lg font-semibold">Patient Document Vault</h2>
          <p className="text-xs text-slate-500">Upload outside prescriptions, imaging scans, or discharge summaries (PDF/JPG/PNG up to 10 MB)</p>
        </div>
      </div>

      <form onSubmit={onSubmit} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
        <Input label="Document title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chest X-Ray / Discharge PDF" />
        <Select label="Category" value={recordType} onChange={(e) => setRecordType(e.target.value as MedicalRecord['type'])}>
          <option value="imaging">Imaging / Scan</option>
          <option value="lab">External Lab</option>
          <option value="diagnosis">Discharge Summary</option>
          <option value="surgery">Surgical Report</option>
          <option value="note">Clinical Note</option>
        </Select>
        <Input label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Facility or date context" />
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">File attachment</label>
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="w-full rounded-xl border border-slate-300 bg-surface p-2 text-xs text-slate-700 file:mr-2 file:rounded-md file:border-0 file:bg-brand-50 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-brand-700 dark:border-white/15 dark:bg-surface-dark-muted dark:text-slate-200"
          />
        </div>
        <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
          <Button type="submit" loading={uploadDoc.isPending} disabled={!file || title.trim().length < 2}>
            Upload &amp; Attach to EHR
          </Button>
        </div>
      </form>
    </Card>
  );
}
