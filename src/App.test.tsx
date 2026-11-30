import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Outlet } from 'react-router-dom';
import type { Profile, Role } from '@/types';
import App from './App';

const authState: {
  status: 'loading' | 'signedOut' | 'signedIn';
  mfaRequired: boolean;
  profile: Profile | null;
} = {
  status: 'signedOut',
  mfaRequired: false,
  profile: null,
};

vi.mock('@/stores/authStore', () => {
  const hook = <T,>(selector?: (s: typeof authState) => T) =>
    selector ? selector(authState) : authState;
  return { useAuthStore: hook };
});

vi.mock('@/components/layout/AppShell', () => ({
  AppShell: () => <Outlet />,
}));

vi.mock('@/components/dev/DevRoleSwitcher', () => ({
  DevRoleSwitcher: () => null,
}));

vi.mock('@/pages/auth/Login', () => ({
  default: () => <div data-testid="login-page">Login Page</div>,
}));

vi.mock('@/pages/services/blood-bank/BloodBankDashboard', () => ({
  default: () => <div data-testid="blood-bank-dashboard">Blood Bank Dashboard</div>,
}));

function profileFor(role: Role): Profile {
  return {
    id: `user-${role}`,
    role,
    requested_role: null,
    full_name: `Test ${role}`,
    phone: null,
    dob: null,
    gender: null,
    blood_group: null,
    avatar_url: null,
    digital_health_id: 'MSH-00000002',
    address: null,
    city: 'Dhaka',
    country: 'BD',
    lat: null,
    lng: null,
    weight_kg: null,
    height_cm: null,
    emergency_contacts: [],
    mfa_enabled: false,
    onboarding_completed: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

describe('App route-level RoleGate enforcement', () => {
  beforeEach(() => {
    authState.status = 'signedOut';
    authState.mfaRequired = false;
    authState.profile = null;
  });

  it('redirects unauthenticated requests to /app/blood to /login', async () => {
    window.history.pushState({}, '', '/app/blood');
    render(<App />);

    expect(await screen.findByTestId('login-page')).toBeInTheDocument();
  });

  it('denies citizen access to /app/blood via RoleGate', async () => {
    authState.status = 'signedIn';
    authState.profile = profileFor('citizen');
    window.history.pushState({}, '', '/app/blood');

    render(<App />);

    expect(await screen.findByText('Access restricted')).toBeInTheDocument();
    expect(screen.queryByTestId('blood-bank-dashboard')).not.toBeInTheDocument();
  });

  it('permits blood_bank access to /app/blood', async () => {
    authState.status = 'signedIn';
    authState.profile = profileFor('blood_bank');
    window.history.pushState({}, '', '/app/blood');

    render(<App />);

    expect(await screen.findByTestId('blood-bank-dashboard')).toBeInTheDocument();
  });
});
