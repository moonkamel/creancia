import { Icon } from '@/components/Icon';

export default function VerifierPage() {
  return (
    <section className="card narrow empty">
      <Icon name="mail" size={40} />
      <h1>Vérifiez votre boîte mail</h1>
      <p className="muted">Nous venons de vous envoyer un lien de connexion. Il est valable 24 heures.</p>
    </section>
  );
}
