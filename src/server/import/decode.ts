// Sans dépendance serveur : utilisé par le composant d'import côté navigateur.

/**
 * Excel « CSV (séparateur : point-virgule) » enregistre en Windows-1252 ; « CSV UTF-8 » en UTF-8.
 * On essaie l'UTF-8 strict, puis on se rabat sur Windows-1252.
 */
export function decodeCsvBytes(bytes: ArrayBuffer | Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
