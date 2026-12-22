'use client';

import { useRef, useState } from 'react';
import { Icon } from './Icon';

/** Valeur à copier. Presse-papiers refusé : le champ est sélectionné, et le bouton ne prétend pas avoir copié. */
export function CopyField({ value, label, button, done }: { value: string; label: string; button: string; done: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      field.current?.focus();
      field.current?.select();
    }
  }
  return (
    <div className="copy">
      <input ref={field} readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="secondary" onClick={copy}>
        <Icon name={copied ? 'check' : 'copy'} size={18} />
        {copied ? done : button}
      </button>
    </div>
  );
}

/** Bouton seul, quand la valeur est déjà lisible à côté. */
export function CopyButton({ value, label, done }: { value: string; label: string; done: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
    } catch {
      setState('failed');
    }
  }
  return (
    <button type="button" className="secondary" onClick={copy}>
      <Icon name={state === 'done' ? 'check' : 'copy'} size={18} />
      {state === 'done' ? done : state === 'failed' ? 'Copie refusée par votre navigateur' : label}
    </button>
  );
}
