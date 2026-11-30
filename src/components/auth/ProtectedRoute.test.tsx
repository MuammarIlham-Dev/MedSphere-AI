import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ProtectedRoute, RoleGate } from './ProtectedRoute';
import type { Profile, Role } from '@/types';

const mockAuthState: {
  status: 'loading' | 'signedOut' | 'signedIn';
  mfaRequired: boolean;
  profile: Profile | null;
} = {
  status: 'signedOut',
  mfaRequired: false,
  profile: null,
};

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => mockAuthState,
}));

function LocationEcho({ label }: { label: string }) {
  const loc = useLocation();
  return <div data-testid="location-echo">{`${label}:${loc.pathname}${loc.search}`}</div>;
}

function makeProfile(role: Role): Profile {
  return {
    id: 'user-1',
    role,
    requested_role: null,
    full_name: 'Test User',
    phone: null,
    dob: null,
    gender: null,
    blood_group: null,
    avatar_url: null,
    digital_health_id: 'MSH-00000001',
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

describe('ProtectedRoute and RoleGate', () => {
  beforeEach(() => {
    mockAuthState.status = 'signedOut';
    mockAuthState.mfaRequired = false;
    mockAuthState.profile = null;
  });

  it('redirects unauthenticated users to /login', () => {
    render(
      <MemoryRouter initialEntries={['/app/citizen']}>
        <Routes>
          <Route path="/login" element={<LocationEcho label="login" />} />
          <Route
            path="/app/citizen"
            element={
              <ProtectedRoute>
                <div>Secret Dashboard</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('location-echo')).toHaveTextContent('login:/login');
    expect(screen.queryByText('Secret Dashboard')).not.toBeInTheDocument();
  });

  it('redirects users with pending MFA challenge to /login?mfa=1', () => {
    mockAuthState.status = 'signedIn';
    mockAuthState.mfaRequired = true;

    render(
      <MemoryRouter initialEntries={['/app/admin']}>
        <Routes>
          <Route path="/login" element={<LocationEcho label="login" />} />
          <Route
            path="/app/admin"
            element={
              <ProtectedRoute>
                <div>Admin Console</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('location-echo')).toHaveTextContent('login:/login?mfa=1');
    expect(screen.queryByText('Admin Console')).not.toBeInTheDocument();
  });

  it('blocks unauthorized roles inside RoleGate and permits allowed roles', () => {
    mockAuthState.status = 'signedIn';
    mockAuthState.profile = makeProfile('citizen');

    const { rerender } = render(
      <RoleGate allow={['blood_bank', 'admin']}>
        <div>Blood Bank Operations</div>
      </RoleGate>,
    );

    expect(screen.getByText('Access restricted')).toBeInTheDocument();
    expect(screen.getByText(/Your role \(citizen\) does not have permission/)).toBeInTheDocument();
    expect(screen.queryByText('Blood Bank Operations')).not.toBeInTheDocument();

    mockAuthState.profile = makeProfile('blood_bank');
    rerender(
      <RoleGate allow={['blood_bank', 'admin']}>
        <div>Blood Bank Operations</div>
      </RoleGate>,
    );

    expect(screen.getByText('Blood Bank Operations')).toBeInTheDocument();
  });
});
