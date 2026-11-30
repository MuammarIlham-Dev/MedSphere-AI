import * as Ably from 'ably';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';

let realtime: Ably.Realtime | null = null;

export function getBloodAbly(): Ably.Realtime {
  if (realtime) return realtime;

  realtime = new Ably.Realtime({
    authCallback: async (_, cb) => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) {
          cb('Unauthenticated for Blood Ably session', null);
          return;
        }
        const res = await fetch(`${env.supabaseUrl}/functions/v1/blood-ably-token`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        if (!res.ok) {
          const errText = await res.text();
          cb(`Blood Ably token request failed: ${res.status} ${errText}`, null);
          return;
        }
        const tokenRequest = await res.json();
        cb(null, tokenRequest);
      } catch (err: unknown) {
        cb(err instanceof Error ? err.message : String(err), null);
      }
    },
    autoConnect: true,
    disconnectedRetryTimeout: 3000,
    suspendedRetryTimeout: 10000,
  });

  return realtime;
}

export function bloodAblyChannel(name: string) {
  return getBloodAbly().channels.get(name);
}

export function closeBloodAbly() {
  realtime?.close();
  realtime = null;
}
