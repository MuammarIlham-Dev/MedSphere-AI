import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CitizenDashboard from './CitizenDashboard';
import type { Profile } from '@/types';

const otherGenderProfile: Profile = {
  id: 'u1',
  role: 'citizen',
  requested_role: null,
  full_name: 'Samira Khan',
  phone: null,
  dob: '1995-01-01',
  gender: 'other',
  blood_group: 'B+',
  avatar_url: null,
  digital_health_id: 'MSH-20000001',
  address: null,
  city: 'Dhaka',
  country: 'BD',
  lat: null,
  lng: null,
  weight_kg: 68,
  height_cm: 170,
  emergency_contacts: [],
  mfa_enabled: false,
  onboarding_completed: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

vi.mock('@/lib/gsap', () => ({
  useReveal: vi.fn(),
  usePageEnter: vi.fn(),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: Profile }) => T) => selector({ profile: otherGenderProfile }),
}));

vi.mock('@/hooks/queries/useAppointmentQueries', () => ({
  useMyAppointments: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  useMyPrescriptions: () => ({ data: [] }),
  useMyMedicalRecords: () => ({ data: [] }),
  useMyLabReports: () => ({ data: [] }),
}));

vi.mock('@/hooks/queries/useBloodQueries', () => ({
  useDonorProfile: () => ({ data: null }),
}));

vi.mock('@/hooks/queries/useBloodBroadcastQueries', () => ({
  useDonorBloodBroadcasts: () => ({ data: [] }),
}));

vi.mock('@/components/intelligence/AiSymptomChecker', () => ({
  AiSymptomChecker: () => <div>AI Checker</div>,
}));

describe('CitizenDashboard Track 4 metrics & shortcuts', () => {
  it('computes neutral Mifflin-St Jeor BMR/TDEE for gender=other and renders Care Shortcuts', () => {
    render(
      <MemoryRouter>
        <CitizenDashboard />
      </MemoryRouter>,
    );

    expect(screen.queryByText('Incomplete Profile')).not.toBeInTheDocument();
    expect(screen.getByText(/Neutral Mifflin-St Jeor estimate/)).toBeInTheDocument();
    expect(screen.getByText('BMI (Body Mass Index)')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Care Messages/i })).toHaveAttribute('href', '/app/messages');
    expect(screen.getByRole('link', { name: /Diagnostics & Home Labs/i })).toHaveAttribute('href', '/app/records#diagnostics');
    expect(screen.getByRole('link', { name: /Family & Dependents/i })).toHaveAttribute('href', '/app/profile#dependents');
  });
});
