import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { useRef } from 'react';
import { useAccessibleFormValidation } from './formValidation';

function TestForm() {
  const formRef = useRef<HTMLFormElement | null>(null);
  const announcerRef = useRef<HTMLDivElement | null>(null);
  useAccessibleFormValidation(formRef, announcerRef);

  return (
    <form ref={formRef} noValidate>
      <div ref={announcerRef} data-testid="announcer" aria-live="polite" />
      <label htmlFor="sym">Symptoms</label>
      <input
        id="sym"
        type="text"
        required
        minLength={3}
        pattern=".{3,}"
        aria-invalid="false"
        data-error="sym-error"
      />
      <div id="sym-error">
        <span role="img" aria-label="Error">!</span> Enter at least 3 characters.
      </div>
    </form>
  );
}

describe('useAccessibleFormValidation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts with aria-invalid="false" and syncs aria-describedby + live announcer on invalid interaction', () => {
    vi.stubGlobal('CSS', { supports: () => false });
    const { getByLabelText, getByTestId } = render(<TestForm />);
    const input = getByLabelText('Symptoms') as HTMLInputElement;
    const announcer = getByTestId('announcer');

    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(input).not.toHaveAttribute('aria-describedby');

    fireEvent.input(input, { target: { value: 'a' } });
    fireEvent.blur(input);

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'sym-error');
    expect(input.classList.contains('user-invalid-fallback')).toBe(true);

    vi.advanceTimersByTime(550);
    expect(announcer.textContent).toContain('Symptoms:');
    expect(announcer.textContent).toContain('Enter at least 3 characters.');

    fireEvent.input(input, { target: { value: 'headache' } });
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('flags untouched required fields on invalid event and clears on reset', () => {
    vi.stubGlobal('CSS', { supports: () => false });
    const { getByLabelText, container } = render(<TestForm />);
    const input = getByLabelText('Symptoms') as HTMLInputElement;
    const form = container.querySelector('form')!;

    fireEvent.invalid(input);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'sym-error');

    fireEvent.reset(form);
    vi.runAllTimers();
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(input).not.toHaveAttribute('aria-describedby');
  });
});
