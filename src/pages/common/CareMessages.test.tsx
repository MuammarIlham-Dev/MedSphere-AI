import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import CareMessages from './CareMessages';
import { chatService } from '@/services/chat.service';

const mockMutate = vi.fn();
const mockSendTyping = vi.fn();
const mockToast = vi.fn();

vi.mock('@/components/transitions/PageTransition', () => ({
  PageTransition: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/services/chat.service', () => ({
  chatService: {
    listMine: vi.fn(),
    forAppointment: vi.fn(),
  },
}));

vi.mock('@/hooks/queries/useChatQueries', () => ({
  useChat: vi.fn(() => ({
    messages: [
      {
        id: 'm1',
        conversation_id: 'conv-1',
        sender_id: 'doc-u1',
        body: 'Please fast 8 hours before your lab test.',
        attachments: [],
        created_at: '2026-11-27T09:00:00Z',
      },
    ],
    typing: null,
    send: { mutate: mockMutate, isPending: false },
    signalTyping: mockSendTyping,
  })),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { profile: { id: string; role: string } }) => unknown) =>
    selector({ profile: { id: 'patient-1', role: 'citizen' } }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: (selector: (s: { toast: typeof mockToast }) => unknown) =>
    selector({ toast: mockToast }),
}));

function renderCareMessages(initialEntry = '/app/messages') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <CareMessages />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('CareMessages inbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads threads, displays existing messages, and sends a reply', async () => {
    vi.mocked(chatService.listMine).mockResolvedValueOnce([
      {
        id: 'conv-1',
        appointment_id: 'apt-1',
        subject: 'Cardiology Follow-up',
        created_at: '2026-11-27T08:00:00Z',
        counterpart_name: 'Karim',
        counterpart_role: 'doctor',
        specialty: 'Cardiology',
        appointment_status: 'confirmed',
        scheduled_at: '2026-11-28T10:00:00Z',
        last_message: 'Please fast 8 hours before your lab test.',
        last_message_at: '2026-11-27T09:00:00Z',
      },
    ]);

    renderCareMessages();

    expect(await screen.findAllByText('Dr. Karim')).not.toHaveLength(0);
    expect((await screen.findAllByText('Please fast 8 hours before your lab test.')).length).toBeGreaterThan(0);

    const input = screen.getByLabelText('Care message');
    fireEvent.change(input, { target: { value: 'Got it, thank you' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    await waitFor(() => {
      expect(mockMutate).toHaveBeenCalledWith('Got it, thank you', expect.any(Object));
    });
  });

  it('opens an appointment thread automatically from the ?appointment= query parameter', async () => {
    vi.mocked(chatService.listMine).mockResolvedValueOnce([]);
    vi.mocked(chatService.forAppointment).mockResolvedValueOnce({
      id: 'conv-99',
      appointment_id: 'apt-99',
      subject: 'Follow-up',
      created_at: '2026-11-27T10:00:00Z',
    });

    renderCareMessages('/app/messages?appointment=apt-99');

    await waitFor(() => {
      expect(chatService.forAppointment).toHaveBeenCalledWith('apt-99');
    });
  });
});
