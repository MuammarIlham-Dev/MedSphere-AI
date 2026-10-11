import { supabase } from '@/lib/supabase';
import { env } from './env';
import * as Ably from 'ably';
import type { AblyEventMap } from '@/types';

let realtime: Ably.Realtime | null = null;

export function getAbly(): Ably.Realtime {
  if (realtime) return realtime;
  realtime = new Ably.Realtime({
    authCallback: async (_, cb) => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) {
          cb('Unauthenticated for Ably session', null);
          return;
        }
        const res = await fetch(env.ablyAuthUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        if (!res.ok) {
          const errText = await res.text();
          cb(`Ably token request failed: ${res.status} ${errText}`, null);
          return;
        }
        const tokenRequest = await res.json();
        cb(null, tokenRequest);
      } catch (err: any) {
        cb(err instanceof Error ? err.message : String(err), null);
      }
    },
    autoConnect: true,
    // Connection recovery: Ably resumes streams for up to 2 min after drops.
    disconnectedRetryTimeout: 5_000,
    suspendedRetryTimeout: 15_000,
  });
  return realtime;
}

export function ablyChannel<K extends keyof AblyEventMap>(name: string) {
  return getAbly().channels.get(name);
}

export function publish<K extends keyof AblyEventMap>(channel: string, event: K, data: AblyEventMap[K]) {
  return ablyChannel(channel).publish(event as string, data as never);
}

export function closeAbly() {
  realtime?.close();
  realtime = null;
}
