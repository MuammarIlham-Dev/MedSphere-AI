import * as Ably from 'ably';
import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { notificationService } from '@/services/notification.service';
import { useUiStore } from '@/stores/uiStore';
import { ablyChannel } from '@/lib/ably';
import type { AblyEventMap, AppNotification } from '@/types';

function canMirrorWebNotification(webPushPref: boolean | undefined): boolean {
  if (webPushPref === false) return false;
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  return window.Notification.permission === 'granted';
}

function showWebNotification(title: string, body?: string | null, tag?: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;
  try {
    new window.Notification(title, {
      body: body ?? undefined,
      icon: '/icons/icon-192.png',
      tag,
    });
  } catch {
    // Ignore environments where window.Notification constructor is disallowed
  }
}

export function useNotifications() {
  const qc = useQueryClient();
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const seenAlertKeysRef = useRef<Map<string, number>>(new Map());

  const query = useQuery({
    queryKey: ['notifications'],
    queryFn: notificationService.list,
    enabled: !!profile,
  });

  useEffect(() => {
    if (!profile) return;

    const emitHighPriorityAlert = (
      alert: Pick<AppNotification, 'type' | 'title' | 'body' | 'priority'> & { id?: string },
    ) => {
      if (alert.priority !== 'critical' && alert.priority !== 'high') return;
      const now = Date.now();
      const dedupeKey = alert.id ?? `${alert.type}:${alert.title}`;
      const previous = seenAlertKeysRef.current.get(dedupeKey);
      if (previous && now - previous < 5_000) return;

      seenAlertKeysRef.current.set(dedupeKey, now);
      if (seenAlertKeysRef.current.size > 100) {
        for (const [key, ts] of seenAlertKeysRef.current.entries()) {
          if (now - ts >= 10_000) seenAlertKeysRef.current.delete(key);
        }
      }

      toast('info', alert.title);
      if (canMirrorWebNotification(profile.notification_preferences?.web_push)) {
        showWebNotification(alert.title, alert.body, `medsphere-${alert.type}`);
      }
    };

    const db = supabase
      .channel(`notify-db-${profile.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` },
        (payload) => {
          const inserted = (payload as { new?: Partial<AppNotification> } | undefined)?.new;
          if (inserted?.title && inserted.type && inserted.priority) {
            emitHighPriorityAlert({
              id: inserted.id,
              type: inserted.type,
              title: inserted.title,
              body: inserted.body ?? null,
              priority: inserted.priority,
            });
          }
          void qc.invalidateQueries({ queryKey: ['notifications'] });
        },
      )
      .subscribe();

    let ably: ReturnType<typeof ablyChannel> | null = null;
    const onPush = (msg: Ably.Message) => {
      const n = msg?.data as AblyEventMap['notify:new']['notification'] | undefined;
      if (n?.title) {
        emitHighPriorityAlert(n);
      }
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    };

    try {
      ably = ablyChannel(`notify:user:${profile.id}`);
      if (ably && typeof ably.subscribe === 'function') {
        Promise.resolve(ably.subscribe('notify:new', onPush)).catch(() => undefined);
      }
    } catch {
      ably = null;
    }

    return () => {
      void supabase.removeChannel(db);
      try {
        if (ably && typeof ably.unsubscribe === 'function') {
          Promise.resolve(ably.unsubscribe('notify:new', onPush)).catch(() => undefined);
        }
      } catch {
        // Ignore Ably cleanup failures when realtime client is unavailable
      }
    };
  }, [profile, qc, toast]);

  const unread = (query.data ?? []).filter((n) => !n.read_at).length;

  const markRead = async (id: string) => {
    try {
      await notificationService.markRead(id);
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // Ignore transient notification read-sync failures
    }
  };

  const markAllRead = async () => {
    if (!profile?.id) return;
    try {
      await notificationService.markAllRead(profile.id);
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // Ignore transient notification read-sync failures
    }
  };

  return { ...query, unread, markRead, markAllRead };
}
