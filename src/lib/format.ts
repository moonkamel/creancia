export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function lateLabel(days: number): string {
  if (days <= 0) return '—';
  return `+${days} j`;
}
