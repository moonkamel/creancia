'use client';

import { startTransition, useActionState, type FormEvent } from 'react';

/** Comme useActionState, sans vider les champs après l'envoi : une erreur ne fait pas perdre la saisie. */
export function useKeptForm<S>(action: (state: Awaited<S>, data: FormData) => S | Promise<S>, initial: Awaited<S>) {
  const [state, dispatch, pending] = useActionState(action, initial);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => dispatch(data));
  };
  return [state, { action: dispatch, onSubmit }, pending] as const;
}
