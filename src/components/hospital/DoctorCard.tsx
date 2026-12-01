import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  MapPin,
  MessageCircle,
  Star,
  Stethoscope,
  ArrowRight,
  BadgeDollarSign,
  Building2,
  CircleUser,
  Heart,
  Brain,
  Bone,
  Eye,
  Baby,
  Activity,
  Microscope,
  Ear,
  Sparkles,
  Globe,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { cn, doctorInitials, formatDate } from '@/lib/utils';
import { BookingModal } from './BookingModal';
import { Modal } from '@/components/ui/Modal';
import { appointmentService } from '@/services/appointment.service';
import { useI18n } from '@/lib/i18n';

const getDepartmentStyle = (specialty: string) => {
  const spec = specialty.toLowerCase();

  if (spec.includes('cardio')) return { icon: Heart, colors: 'bg-rose-100 text-rose-500', fill: 'fill-rose-500/50' };
  if (spec.includes('neuro')) return { icon: Brain, colors: 'bg-purple-100 text-purple-600', fill: 'fill-purple-600/50' };
  if (spec.includes('ortho')) return { icon: Bone, colors: 'bg-amber-100 text-amber-600', fill: 'fill-amber-600/50' };
  if (spec.includes('opthal') || spec.includes('eye')) return { icon: Eye, colors: 'bg-cyan-100 text-cyan-600', fill: 'fill-cyan-600/50' };
  if (spec.includes('pedia')) return { icon: Baby, colors: 'bg-pink-100 text-pink-500', fill: 'fill-pink-500/50' };
  if (spec.includes('ent') || spec.includes('ear')) return { icon: Ear, colors: 'bg-orange-100 text-orange-600', fill: 'fill-orange-600/50' };
  if (spec.includes('patho') || spec.includes('lab')) return { icon: Microscope, colors: 'bg-emerald-100 text-emerald-600', fill: 'fill-emerald-600/50' };
  if (spec.includes('surge')) return { icon: Activity, colors: 'bg-red-100 text-red-600', fill: 'fill-red-600/50' };
  if (spec.includes('derma')) return { icon: Sparkles, colors: 'bg-fuchsia-100 text-fuchsia-600', fill: 'fill-fuchsia-600/50' };

  return { icon: Stethoscope, colors: 'bg-blue-100 text-blue-600', fill: 'fill-blue-600/50' };
};

export interface SupabaseDoctor {
  id: string;
  specialty: string;
  qualifications: string[];
  languages?: string[];
  experience_years: number;
  consultation_fee: number;
  video_enabled?: boolean;
  clinic_enabled?: boolean;
  full_name: string;
  avatar_url: string | null;
  city: string | null;
  gender: string | null;
  phone: string | null;
  hospital_id?: string | null;
  hospital_name: string | null;
  rating_avg: number;
  rating_count: number;
  bio: string | null;
}

interface DoctorCardProps {
  doctor: SupabaseDoctor;
  style?: React.CSSProperties;
  initialReferralId?: string;
  initialTriageSummary?: string;
}

function getDefaultDoctorAvatar(gender: string | null | undefined): string {
  return gender?.trim().toLowerCase() === 'female'
    ? '/avatars/doctor_female.jpg'
    : '/avatars/doctor_male.jpg';
}

function getConsultModeLabel(doctor: SupabaseDoctor): string {
  const hasClinic = doctor.clinic_enabled;
  const hasVideo = doctor.video_enabled;
  if (hasClinic === true && hasVideo === true) return '(Clinic & Video)';
  if (hasVideo === true && hasClinic === false) return '(Video only)';
  if (hasClinic === true && hasVideo === false) return '(In-person)';
  if (hasClinic === false && hasVideo === false) return '(Schedule only)';
  return '(Clinic / Video)';
}

export function DoctorCard({ doctor, style, initialReferralId, initialTriageSummary }: DoctorCardProps) {
  const { t } = useI18n();
  const [isBookingOpen, setIsBookingOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const fallbackAvatar = getDefaultDoctorAvatar(doctor.gender);
  const primaryAvatar = doctor.avatar_url?.trim() || fallbackAvatar;
  const [avatarSrc, setAvatarSrc] = useState(primaryAvatar);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setAvatarSrc(primaryAvatar);
    setImgFailed(false);
  }, [primaryAvatar]);

  const reviewsQuery = useQuery({
    queryKey: ['doctor-public-reviews', doctor.id],
    queryFn: () => appointmentService.getDoctorPublicReviews(doctor.id),
    enabled: reviewsOpen,
  });

  const initials = doctorInitials(doctor.full_name);

  const credentials = doctor.qualifications || [];
  const rating = Number(doctor.rating_avg ?? 0).toFixed(1);
  const reviewCount = doctor.rating_count ?? 0;

  const specializations = doctor.specialty.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3);
  const primarySpecialty = specializations[0] || 'General';
  const deptStyle = getDepartmentStyle(primarySpecialty);
  const DeptIcon = deptStyle.icon;

  const description = doctor.bio || 'No biography provided by this professional.';
  const designation = credentials.some((q) => q.toLowerCase().includes('prof')) ? 'Professor' : 'Doctor';

  // Preserve 0 accurately (no truthy fallback to 500!)
  const parsedFee = Number(doctor.consultation_fee ?? 0);
  const consultationFee = Number.isFinite(parsedFee) && parsedFee >= 0 ? String(parsedFee) : '0';
  const consultModeBadge = getConsultModeLabel(doctor);

  return (
    <div
      style={style}
      className={cn(
        'group w-full rounded-xl bg-white dark:bg-surface-dark-soft border border-slate-100 dark:border-white/10 shadow-sm',
        'transition-all duration-300 lg:hover:shadow-lg lg:hover:border-blue-200 lg:hover:-translate-y-1',
        'flex flex-col lg:flex-row p-3.5 gap-4',
      )}
    >
      {/* Left Column: Fixed Avatar */}
      <div className="relative shrink-0 w-full lg:w-[180px] h-[220px] rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-900">
        {!imgFailed ? (
          <img
            src={avatarSrc}
            alt={doctor.full_name}
            className="w-full h-full object-cover object-top"
            loading="lazy"
            onError={() => {
              if (avatarSrc !== fallbackAvatar && avatarSrc !== '/doctor-avatar.jpg') {
                setAvatarSrc(fallbackAvatar);
              } else if (avatarSrc === fallbackAvatar && fallbackAvatar !== '/doctor-avatar.jpg') {
                setAvatarSrc('/doctor-avatar.jpg');
              } else {
                setImgFailed(true);
              }
            }}
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-3xl font-bold text-slate-400 bg-slate-100 dark:bg-slate-800">
            {initials}
          </span>
        )}

        {/* Verification Status Badge */}
        <div className="absolute top-1.5 left-1 flex items-center gap-1.5 px-2 py-1 rounded-full bg-emerald-50 text-emerald-600 shadow-sm border border-emerald-100">
          <div className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          <span className="text-[10px] font-bold tracking-wide">Verified Clinician</span>
        </div>

        {/* Clickable Rating Badge -> Verified Reviews Modal */}
        <button
          type="button"
          onClick={() => setReviewsOpen(true)}
          aria-label={`Inspect ${reviewCount} verified reviews for ${doctor.full_name}`}
          className="absolute bottom-1 left-1.5 flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-900/85 hover:bg-slate-900 shadow-sm backdrop-blur-sm transition-colors"
        >
          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
          <span className="text-[12px] font-bold text-white">{rating}</span>
          <span className="text-[10px] font-medium text-slate-200 underline decoration-dotted">({reviewCount} reviews)</span>
        </button>
      </div>

      {/* Middle Column: Doctor Details */}
      <div className="flex-1 flex flex-col min-w-0 pt-1 pb-1 lg:pr-4">
        <div className="flex items-center justify-between mb-2 gap-2">
          <div className={cn('flex items-center gap-1.5 w-fit px-1.5 py-1 rounded-lg', deptStyle.colors)}>
            <DeptIcon className={cn('w-3.5 h-3.5 stroke-[2.5]', deptStyle.fill)} />
            <span className="text-[11px] font-bold">{primarySpecialty}</span>
          </div>
          {doctor.languages && doctor.languages.length > 0 && (
            <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <Globe className="w-3 h-3 shrink-0" />
              <span className="truncate">{doctor.languages.join(', ')}</span>
            </div>
          )}
        </div>

        <h3 className="text-lg font-bold text-slate-900 dark:text-white leading-snug mb-0.5 truncate">
          {doctor.full_name}
        </h3>

        <p className="text-[12px] text-slate-700 dark:text-slate-300 font-normal truncate mb-2">
          {credentials.join(' \u00A0\u00A0•\u00A0\u00A0 ')}
        </p>

        <div className="hidden lg:flex items-center gap-1.5 mb-2 w-fit px-1.5 py-1 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300">
          <CircleUser className="w-4 h-4 stroke-[2]" />
          <span className="text-xs font-bold">{designation}</span>
        </div>

        <p className="text-[12px] text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 pr-0">
          {description}
        </p>

        <div className="mt-3 flex items-center gap-6 lg:justify-between pt-3 border-t border-slate-250 dark:border-white/10">
          <div className="flex items-center gap-1.5">
            <CalendarDays className="w-4 h-4 text-slate-600 dark:text-slate-400 stroke-[1.5] shrink-0 -mt-3" />
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate">{doctor.experience_years} years</span>
              <span className="text-[10px] text-slate-600 dark:text-slate-400 truncate">experience</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-slate-600 dark:text-slate-400 stroke-[1.5] shrink-0 -mt-3" />
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate">{doctor.city || 'Not provided'}</span>
              <span className="text-[10px] text-slate-600 dark:text-slate-400 truncate">{doctor.hospital_name || 'Independent Practitioner'}</span>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-slate-600 dark:text-slate-400 stroke-[1.5] shrink-0 -mt-3" />
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate">{credentials[0] || 'MBBS'}</span>
              <span className="text-[10px] text-slate-600 dark:text-slate-400 truncate">{doctor.specialty.split(',')[0]}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Booking & Details */}
      <div className="shrink-0 w-full lg:w-[280px] xl:w-[300px] lg:pl-5 border-t lg:border-t-0 lg:border-l border-dashed border-slate-200 dark:border-white/10 flex flex-col relative pt-1">
        <div className="flex flex-col gap-2 flex-1 mt-1">
          <div className="flex gap-2 items-start pb-2">
            <BadgeDollarSign className="w-4.5 h-4.5 text-[#1a4a8d] stroke-[2.5] bg-[#1a4a8d]/10 rounded-lg p-1 shrink-0" />
            <div className="flex flex-col">
              <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5">Consultation Fee</span>
              <div className="flex items-baseline gap-2 -mt-1">
                <span className="text-[22px] font-bold text-slate-900 dark:text-white">৳</span>
                <span className="text-[18px] font-bold text-slate-900 dark:text-white">{consultationFee}</span>
                <span className="relative -top-[3px] px-1.5 py-1 rounded bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 text-[10px] font-bold tracking-wide">
                  {consultModeBadge}
                </span>
              </div>
            </div>
          </div>

          <div className="flex gap-2 items-start pb-2">
            <CalendarDays className="w-4.5 h-4.5 text-[#1a4a8d] stroke-[2.5] bg-[#1a4a8d]/10 rounded-lg p-1 shrink-0" />
            <div className="flex flex-col">
              <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5">Next Available</span>
              <div className="flex items-center gap-3 pb-1">
                <span className="text-[14px] font-bold text-slate-900 dark:text-white truncate">Check Schedules</span>
                <button
                  type="button"
                  onClick={() => setIsBookingOpen(true)}
                  className="text-[11px] font-semibold text-[#1a4a8d] dark:text-brand-400 hover:text-blue-700 hover:underline flex items-center gap-0.5 shrink-0"
                >
                  View all slots
                  <ArrowRight className="w-3 h-3 stroke-[2]" />
                </button>
              </div>
            </div>
          </div>

          <div className="hidden lg:flex gap-2 items-start">
            <Stethoscope className="w-4.5 h-4.5 text-[#1a4a8d] stroke-[2.5] bg-[#1a4a8d]/10 rounded-lg p-1 shrink-0" />
            <div className="flex flex-col">
              <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5">Specializations</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {specializations.map((spec, i) => (
                  <span key={i} className="px-2 py-0.5 rounded-full bg-blue-50/80 text-blue-600 dark:bg-blue-950/40 dark:text-blue-300 text-[10px] font-bold">
                    {spec}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="flex gap-2 mt-3 flex-wrap">
          <button
            type="button"
            onClick={() => setIsBookingOpen(true)}
            className="flex-1 min-w-[140px] h-8 rounded-lg bg-[#1a4a8d] hover:bg-[#12366b] text-white text-[13px] font-bold flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <CalendarDays className="w-[15px] h-[15px]" />
            Book Appointment
          </button>
          <button
            type="button"
            onClick={() => setReviewsOpen(true)}
            className="shrink-0 h-8 px-3 flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-[12px] font-semibold transition-colors bg-white shadow-sm dark:border-white/10 dark:bg-surface-dark-muted dark:text-slate-200"
          >
            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
            {t('directory.viewReviews')} ({reviewCount})
          </button>
          {doctor.phone && (
            <a
              href={`tel:${doctor.phone}`}
              className="shrink-0 h-8 px-3 flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-[13px] font-bold transition-colors bg-white shadow-sm"
            >
              <MessageCircle className="w-[15px] h-[15px] text-slate-700" />
              Call
            </a>
          )}
        </div>
      </div>

      {/* Verified Public Reviews Modal */}
      <Modal
        open={reviewsOpen}
        onClose={() => setReviewsOpen(false)}
        title={`Verified Reviews · ${doctor.full_name}`}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-white/5">
            <div className="flex items-center gap-2">
              <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
              <span className="text-lg font-bold text-slate-900 dark:text-white">{rating}</span>
              <span className="text-xs text-slate-500">({reviewCount} verified {reviewCount === 1 ? 'consultation' : 'consultations'})</span>
            </div>
            <span className="text-xs font-medium text-emerald-600">Verified Patient Feedback</span>
          </div>

          <div className="max-h-72 overflow-y-auto space-y-3">
            {reviewsQuery.isLoading && (
              <p className="py-6 text-center text-sm text-slate-500">Loading patient reviews...</p>
            )}
            {reviewsQuery.isError && (
              <p className="py-6 text-center text-sm text-rose-600">Unable to load reviews right now.</p>
            )}
            {!reviewsQuery.isLoading && !reviewsQuery.isError && (reviewsQuery.data ?? []).length === 0 && (
              <p className="py-6 text-center text-sm text-slate-500">No written patient reviews yet.</p>
            )}
            {(reviewsQuery.data ?? []).map((rev, idx) => (
              <div key={`${rev.created_at}-${idx}`} className="rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{rev.reviewer_label || 'Patient'}</span>
                  <div className="flex items-center gap-1 text-amber-500">
                    <Star className="h-3.5 w-3.5 fill-amber-400" />
                    <span className="text-xs font-bold">{rev.rating}/5</span>
                  </div>
                </div>
                {rev.comment && <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{rev.comment}</p>}
                <p className="mt-1 text-[11px] text-slate-400">{formatDate(rev.created_at)}</p>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* Booking Modal */}
      {isBookingOpen && (
        <BookingModal
          doctor={doctor}
          isOpen={isBookingOpen}
          onClose={() => setIsBookingOpen(false)}
          initialReferralId={initialReferralId}
          initialTriageSummary={initialTriageSummary}
        />
      )}
    </div>
  );
}
