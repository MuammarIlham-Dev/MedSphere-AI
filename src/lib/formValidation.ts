import { useEffect, type RefObject } from 'react';

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isFormControl(el: EventTarget | null): el is FormControl {
  return Boolean(
    el &&
      el instanceof HTMLElement &&
      el.matches('input, select, textarea'),
  );
}

function linkError(el: FormControl, shown: boolean): void {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) {
    el.setAttribute('aria-describedby', ids.join(' '));
  } else {
    el.removeAttribute('aria-describedby');
  }
}

function spokenText(node: HTMLElement): string {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
    n.replaceWith(`${n.getAttribute('aria-label') ?? ''}: `);
  });
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Synchronizes CSS `:user-invalid` (with JS fallback for older engines) to
 * `aria-invalid`, dynamic `aria-describedby`, and a single polite live region
 * announcer so screen readers announce errors only after interaction.
 */
export function useAccessibleFormValidation(
  formRef: RefObject<HTMLFormElement | null>,
  announcerRef: RefObject<HTMLDivElement | null>,
): void {
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    const supportsUserInvalid =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('selector(:user-invalid)');

    const dirtyState = new WeakMap<FormControl, { hasInteracted: boolean; hasBlurred: boolean }>();
    const flagged = new WeakSet<FormControl>();
    const announced = new WeakSet<FormControl>();
    let announceTimer: ReturnType<typeof setTimeout> | undefined;
    let announcedField: FormControl | null = null;

    const announceError = (el: FormControl) => {
      const errorId = el.dataset.error;
      const announcer = announcerRef.current;
      if (!errorId || !announcer) return;
      const errorEl = document.getElementById(errorId);
      if (!errorEl) return;
      const labelEl = el.labels?.[0];
      const label = labelEl ? `${spokenText(labelEl)}: ` : '';
      clearTimeout(announceTimer);
      announcer.textContent = '';
      announcedField = el;
      announceTimer = setTimeout(() => {
        if (announcerRef.current) {
          announcerRef.current.textContent = label + spokenText(errorEl);
        }
      }, 500);
    };

    const syncControl = (el: FormControl, announce = false, forceFallbackInvalid = false) => {
      let invalid = false;
      if (supportsUserInvalid) {
        invalid = el.matches(':user-invalid');
      } else {
        const st = dirtyState.get(el);
        invalid = (forceFallbackInvalid || Boolean(st?.hasInteracted && st?.hasBlurred)) && !el.validity.valid;
        el.classList.toggle('user-invalid-fallback', invalid);
      }

      if (invalid) {
        if (announce && !announced.has(el)) {
          announceError(el);
          announced.add(el);
        }
        el.setAttribute('aria-invalid', 'true');
        linkError(el, true);
        flagged.add(el);
      } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
        el.setAttribute('aria-invalid', 'false');
        linkError(el, false);
        flagged.delete(el);
        announced.delete(el);
        if (announcedField === el) {
          clearTimeout(announceTimer);
          if (announcerRef.current) announcerRef.current.textContent = '';
        }
      }
    };

    form.querySelectorAll<FormControl>('input, select, textarea').forEach((el) => {
      syncControl(el, false);
    });

    const onBlur = (e: Event) => {
      if (!isFormControl(e.target)) return;
      const st = dirtyState.get(e.target) ?? { hasInteracted: false, hasBlurred: false };
      st.hasBlurred = true;
      dirtyState.set(e.target, st);
      syncControl(e.target, true);
    };

    const onInput = (e: Event) => {
      if (!isFormControl(e.target)) return;
      const st = dirtyState.get(e.target) ?? { hasInteracted: false, hasBlurred: false };
      st.hasInteracted = true;
      dirtyState.set(e.target, st);
      if (e.target.hasAttribute('aria-invalid')) {
        syncControl(e.target, false);
      }
    };

    const onChange = (e: Event) => {
      if (!isFormControl(e.target)) return;
      const st = dirtyState.get(e.target) ?? { hasInteracted: true, hasBlurred: true };
      st.hasInteracted = true;
      st.hasBlurred = true;
      dirtyState.set(e.target, st);
      syncControl(e.target, true);
    };

    const onInvalid = (e: Event) => {
      if (!isFormControl(e.target)) return;
      dirtyState.set(e.target, { hasInteracted: true, hasBlurred: true });
      announced.add(e.target);
      syncControl(e.target, false, true);
    };

    const onReset = () => {
      setTimeout(() => {
        form.querySelectorAll<FormControl>('input, select, textarea').forEach((el) => {
          dirtyState.delete(el);
          el.classList.remove('user-invalid-fallback');
          syncControl(el, false);
        });
      });
    };

    form.addEventListener('blur', onBlur, true);
    form.addEventListener('input', onInput);
    form.addEventListener('change', onChange, true);
    form.addEventListener('invalid', onInvalid, true);
    form.addEventListener('reset', onReset, true);

    return () => {
      clearTimeout(announceTimer);
      form.removeEventListener('blur', onBlur, true);
      form.removeEventListener('input', onInput);
      form.removeEventListener('change', onChange, true);
      form.removeEventListener('invalid', onInvalid, true);
      form.removeEventListener('reset', onReset, true);
    };
  }, [formRef, announcerRef]);
}
