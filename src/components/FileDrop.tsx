'use client';

import { useState, type ChangeEvent, type InputHTMLAttributes } from 'react';
import { Icon } from './Icon';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; hint?: string };

/** Zone de dépôt : le vrai champ fichier la recouvre, donc clic, clavier et glisser-déposer restent ceux du navigateur. */
export function FileDrop({ label, hint, onChange, ...input }: Props) {
  const [names, setNames] = useState<string[]>([]);
  function change(e: ChangeEvent<HTMLInputElement>) {
    setNames([...(e.currentTarget.files ?? [])].map((f) => f.name));
    onChange?.(e);
  }
  return (
    <label className="drop">
      <Icon name="upload" size={24} />
      <span className="drop-label">{label}</span>
      <span className="muted small break-anywhere">{names.length ? names.join(', ') : hint ?? 'Touchez pour choisir, ou glissez le fichier ici.'}</span>
      <input type="file" onChange={change} {...input} />
    </label>
  );
}
