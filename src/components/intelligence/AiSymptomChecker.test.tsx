import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AiSymptomChecker } from './AiSymptomChecker';

const mockNavigate = vi.fn();
const mockMutate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('@/hooks/queries/useAiQueries', () => ({
  useSymptomChecker: () => ({
    isPending: false,
    data: { guidance: 'Consult a cardiologist promptly.', confidence: 'High', disclaimer: true },
    mutate: mockMutate,
  }),
}));

describe('AiSymptomChecker', () => {
  it('navigates to /app/directory?triage=... when Book Recommended Care is clicked', () => {
    mockMutate.mockImplementationOnce((_form, opts) => {
      opts?.onSuccess?.({ guidance: 'Consult a cardiologist promptly.', confidence: 'High', disclaimer: true });
    });

    render(
      <MemoryRouter>
        <AiSymptomChecker />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('What are your main symptoms?'), { target: { value: 'Chest tightness' } });
    fireEvent.change(screen.getByLabelText('Duration'), { target: { value: '2 days' } });
    fireEvent.click(screen.getByRole('button', { name: /Analyze Symptoms/i }));

    fireEvent.click(screen.getByRole('button', { name: /Book Recommended Care/i }));
    expect(mockNavigate).toHaveBeenCalledWith(expect.stringMatching(/^\/app\/directory\?triage=/));
    const targetUrl = mockNavigate.mock.calls[0]?.[0] as string;
    expect(decodeURIComponent(targetUrl)).toContain('Chest tightness');
  });
});
