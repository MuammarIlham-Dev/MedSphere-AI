import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IoChatbubblesOutline, IoSendOutline } from 'react-icons/io5';
import { PageTransition } from '@/components/transitions/PageTransition';
import { PageHeader, EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { chatService } from '@/services/chat.service';
import { useChat } from '@/hooks/queries/useChatQueries';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';

export default function CareMessages() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const appointmentParam = searchParams.get('appointment');
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const threads = useQuery({
    queryKey: ['care-conversations', profile?.id],
    queryFn: chatService.listMine,
    enabled: !!profile?.id,
  });

  useEffect(() => {
    if (!appointmentParam || !profile?.id) return;
    let active = true;
    chatService.forAppointment(appointmentParam)
      .then((conv) => {
        if (!active) return;
        setSelectedId(conv.id);
        void qc.invalidateQueries({ queryKey: ['care-conversations'] });
        setSearchParams({}, { replace: true });
      })
      .catch((err) => {
        if (!active) return;
        toast('error', err instanceof Error ? err.message : 'Unable to open care conversation');
        setSearchParams({}, { replace: true });
      });
    return () => { active = false; };
  }, [appointmentParam, profile?.id, qc, setSearchParams, toast]);

  useEffect(() => {
    if (!selectedId && threads.data?.length) {
      setSelectedId(threads.data[0]?.id);
    }
  }, [selectedId, threads.data]);

  const activeThread = (threads.data ?? []).find((t) => t.id === selectedId);
  const { messages, typing, send, signalTyping } = useChat(selectedId);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length]);

  const submit = () => {
    const body = draft.trim();
    if (!body || !selectedId) return;
    setDraft('');
    send.mutate(body, {
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ['care-conversations'] });
      },
      onError: () => {
        toast('error', 'Message could not be delivered');
      },
    });
  };

  return (
    <PageTransition>
      <PageHeader
        title="Care Messaging Inbox"
        subtitle="Encrypted appointment-linked messaging between patients and their treating clinicians"
      />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card className="overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3 dark:border-white/5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Conversations</h2>
          </div>
          <div className="max-h-[65vh] divide-y divide-slate-100 overflow-y-auto dark:divide-white/5">
            {threads.isLoading && <div className="p-4"><Skeleton className="h-16 w-full" /></div>}
            {!threads.isLoading && !(threads.data ?? []).length && (
              <div className="p-6">
                <EmptyState
                  title="No care threads yet"
                  hint="Open a conversation from any confirmed or completed appointment."
                />
              </div>
            )}
            {(threads.data ?? []).map((thread) => (
              <button
                key={thread.id}
                type="button"
                onClick={() => setSelectedId(thread.id)}
                className={cn(
                  'w-full px-4 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-surface-dark-muted',
                  selectedId === thread.id && 'bg-brand-50/70 dark:bg-brand-950/30',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {thread.counterpart_role === 'doctor' ? `Dr. ${thread.counterpart_name}` : thread.counterpart_name}
                  </p>
                  {thread.appointment_status && (
                    <Badge tone="neutral">{thread.appointment_status.replace('_', ' ')}</Badge>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {thread.specialty ?? thread.subject ?? 'Consultation thread'}
                </p>
                {thread.last_message && (
                  <p className="mt-1 truncate text-xs text-slate-400">{thread.last_message}</p>
                )}
                <p className="mt-1 text-[10px] text-slate-400">
                  {thread.last_message_at ? timeAgo(thread.last_message_at) : formatDateTime(thread.created_at)}
                </p>
              </button>
            ))}
          </div>
        </Card>

        <Card className="flex min-h-[520px] flex-col overflow-hidden">
          {!activeThread ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <EmptyState
                title="Select a conversation"
                hint="Patients and clinicians can coordinate follow-ups and clarify care plans here."
                action={<IoChatbubblesOutline className="h-10 w-10 text-slate-300" />}
              />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5 dark:border-white/5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    {activeThread.counterpart_role === 'doctor'
                      ? `Dr. ${activeThread.counterpart_name}`
                      : activeThread.counterpart_name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {activeThread.specialty ? `${activeThread.specialty} · ` : ''}
                    {activeThread.subject ?? 'Care follow-up'}
                  </p>
                </div>
                {activeThread.scheduled_at && (
                  <span className="text-xs text-slate-400">Visit {formatDateTime(activeThread.scheduled_at)}</span>
                )}
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-5">
                {messages.length === 0 && (
                  <p className="py-12 text-center text-sm text-slate-400">
                    No messages yet. Send the first care note below.
                  </p>
                )}
                {messages.map((m) => {
                  const mine = m.sender_id === profile?.id;
                  return (
                    <div
                      key={m.id}
                      className={cn(
                        'max-w-[78%] rounded-2xl px-4 py-2.5 text-sm',
                        mine
                          ? 'ml-auto bg-brand-600 text-white'
                          : 'bg-surface-muted text-slate-900 dark:bg-surface-dark-muted dark:text-slate-100',
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      <p className={cn('mt-1 text-[10px]', mine ? 'text-white/75' : 'text-slate-400')}>
                        {formatDateTime(m.created_at)}
                      </p>
                    </div>
                  );
                })}
                {typing && (
                  <p className="text-xs italic text-slate-400">{typing.name} is typing…</p>
                )}
                <div ref={endRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
                className="flex gap-2 border-t border-slate-100 p-4 dark:border-white/5"
              >
                <input
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    signalTyping(true);
                  }}
                  onBlur={() => signalTyping(false)}
                  placeholder="Write a clinical follow-up message…"
                  aria-label="Care message"
                  className="flex-1 rounded-xl border border-slate-300 bg-surface px-3.5 py-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                />
                <Button type="submit" disabled={!draft.trim() || send.isPending}>
                  <IoSendOutline className="h-4 w-4" /> Send
                </Button>
              </form>
            </>
          )}
        </Card>
      </div>
    </PageTransition>
  );
}
