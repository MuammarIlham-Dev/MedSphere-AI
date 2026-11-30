import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import { publish } from '@/lib/ably';
import type { CareConversationSummary, ChatMessage, Conversation } from '@/types';

export const chatService = {
  listMine: (): Promise<CareConversationSummary[]> =>
    unwrap<CareConversationSummary[]>(supabase.rpc('get_my_conversations')),

  async forAppointment(appointmentId: string): Promise<Conversation> {
    return unwrap<Conversation>(supabase.rpc('get_or_create_appointment_conversation', {
      p_appointment_id: appointmentId,
    }));
  },

  history: (conversationId: string) =>
    unwrap<ChatMessage[]>(supabase.from('messages').select('*')
      .eq('conversation_id', conversationId).order('created_at').limit(200)),

  async send(conversationId: string, body: string): Promise<ChatMessage> {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    const message = await unwrap<ChatMessage>(
      supabase.from('messages').insert({ conversation_id: conversationId, sender_id: uid, body }).select().single());
    void publish(`chat:${conversationId}`, 'chat:message', { message }).catch(() => undefined);
    return message;
  },
};
