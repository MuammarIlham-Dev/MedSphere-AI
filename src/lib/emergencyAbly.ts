import * as Ably from 'ably';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';

let realtime: Ably.Realtime | null = null;

export function getEmergencyAbly(): Ably.Realtime {
  if (realtime) return realtime;
  realtime = new Ably.Realtime({
    authCallback: async (_, cb) => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) {
          cb('Unauthenticated for Emergency Ably session', null);
          return;
        }
        const res = await fetch(`${env.supabaseUrl}/functions/v1/emergency-ably-token`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        if (!res.ok) {
          const errText = await res.text();
          cb(`Emergency Ably token request failed: ${res.status} ${errText}`, null);
          return;
        }
        const tokenRequest = await res.json();
        cb(null, tokenRequest);
      } catch (err: unknown) {
        cb(err instanceof Error ? err.message : String(err), null);
      }
    },
    autoConnect: true,
    disconnectedRetryTimeout: 3_000,
    suspendedRetryTimeout: 10_000,
  });
  return realtime;
}

export function normalizeCitySlug(city: string | null | undefined): string {
  const normalized = (city ?? '').trim().toLowerCase();
  return normalized || 'national';
}

export function sosOperatorChannel(city: string | null | undefined): string {
  return `sos:operator:${normalizeCitySlug(city)}`;
}

export function emergencyChannel(name: string) {
  return getEmergencyAbly().channels.get(name);
}

export async function authorizeEmergencyAbly() {
  return getEmergencyAbly().auth.authorize();
}

export function publishEmergencyLocation(
  ambulanceId: string,
  lat: number,
  lng: number,
) {
  return emergencyChannel(`track:ambulance:${ambulanceId}`).publish('track:loc', {
    ambulanceId,
    lat,
    lng,
    at: new Date().toISOString(),
  });
}

export function closeEmergencyAbly() {
  realtime?.close();
  realtime = null;
}
