/** Entreprise affichée au moment où le formulaire a été ouvert : si elle a changé dans un autre onglet, l'action est refusée. */
export function Company({ id }: { id: string }) {
  return <input type="hidden" name="entreprise" value={id} />;
}
