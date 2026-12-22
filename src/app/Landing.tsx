import Link from 'next/link';
import { Icon, type IconName } from '@/components/Icon';
import { addDays } from '@/domain/dates';
import { DEFAULT_STEPS, STEP_LABELS } from '@/domain/scenario';
import type { ISODate } from '@/domain/types';
import { LateSimulator } from './LateSimulator';
import './landing.css';

const when = (offset: number) => (offset < 0 ? `${-offset} jours avant l’échéance` : offset === 1 ? 'Le lendemain' : `${offset} jours après`);

const Start = ({ children = 'Commencer gratuitement' }: { children?: string }) => <Link className="button lp-cta" href="/connexion">{children}</Link>;

function Point({ icon, title, children }: { icon: IconName; title: string; children: string }) {
  return (
    <li>
      <Icon name={icon} size={24} />
      <div><h3>{title}</h3><p>{children}</p></div>
    </li>
  );
}

const QUESTIONS: Array<[string, string]> = [
  ['Mes clients vont-ils mal le prendre ?', 'Les premiers messages sont courtois et partent d’un possible oubli. Vous choisissez le ton, vous relisez les modèles, et la veille de chaque envoi vous pouvez encore l’annuler.'],
  ['Et si mon client a déjà payé ?', 'Vous notez le paiement en un geste et tout s’arrête. La veille d’un envoi, Créancia vous prévient : c’est le moment de vérifier.'],
  ['Une intelligence artificielle écrit-elle à mes clients ?', 'Elle peut lire vos factures et adapter le texte des relances. Les montants, vos coordonnées bancaires et les mentions légales sont toujours écrits par le programme, et vous validez vous-même chaque mise en demeure.'],
  ['Est-ce une société de recouvrement ?', 'Non. C’est un logiciel : vous relancez vos clients, en votre nom. L’argent arrive directement sur votre compte et ne passe jamais par nous.'],
  ['Et pour mes clients particuliers ?', 'Créancia est pensé pour les factures entre professionnels. Les pénalités légales et la procédure sans juge ne s’appliquent pas aux particuliers.'],
];

/** Page publique, à l'adresse « / » pour un visiteur sans session. */
export function Landing({ today }: { today: ISODate }) {
  return (
    <div className="lp">
      <section className="lp-hero">
        <div className="lp-wrap lp-hero-grid">
          <div className="lp-pitch">
            <h1>Vos factures payées, sans y passer vos soirées.</h1>
            <p>Créancia relance vos clients en votre nom, ajoute ce que la loi vous accorde et prépare la suite s’ils ne répondent pas.</p>
            <Start />
            <p className="small">Sans carte bancaire. Rien ne part tant que vous n’avez pas activé les relances.</p>
          </div>
          <LateSimulator today={today} initialDueDate={addDays(today, -45)} />
        </div>
      </section>

      <section className="lp-wrap lp-path" aria-labelledby="parcours">
        <div className="lp-aside">
          <h2 id="parcours">Le bon message, au bon moment</h2>
          <p>Voici les vrais textes. Ouvrez-les, changez-les, avancez ou reculez les dates. Dès que votre client paie ou signale un problème, tout s’arrête.</p>
        </div>
        <ol className="lp-steps">
          {DEFAULT_STEPS.map((s) => (
            <li key={s.kind}>
              <details name="parcours" open={s.kind === 'CONSTAT'}>
                <summary><span><strong>{STEP_LABELS[s.kind]}</strong><span className="muted">{when(s.offsetDays)}</span></span></summary>
                <p className="message-text">{s.bodyTemplate.replaceAll('{facture}', 'F-2026-118')}</p>
              </details>
            </li>
          ))}
          <li className="lp-last"><strong>Toujours rien ?</strong> Le dossier est prêt pour un commissaire de justice.</li>
        </ol>
      </section>

      <section className="lp-band">
        <div className="lp-wrap lp-duo">
          <div>
            <h2>Un client qui peut répondre paie plus facilement</h2>
            <p>Chaque relance contient un lien vers une page à votre nom, sans compte à créer.</p>
            <ul className="lp-points">
              <Point icon="coins" title="Il paie">Par virement, avec votre IBAN et la bonne référence. Par carte ou prélèvement si vous l’activez.</Point>
              <Point icon="calendar" title="Il demande un délai">De deux à six mensualités, dans les limites que vous avez fixées.</Point>
              <Point icon="alert" title="Il signale un désaccord">Les relances s’arrêtent et vous reprenez la discussion.</Point>
            </ul>
          </div>
          <img className="lp-phone" src="/accueil/client.webp" width={780} height={1380} loading="lazy" alt="La page que reçoit votre client : montant dû, coordonnées de virement et bouton pour proposer un échéancier." />
        </div>
      </section>

      <section className="lp-wrap lp-duo lp-flip">
        <div>
          <h2>Vous ouvrez Créancia, vous savez où est votre argent</h2>
          <p>Ajoutez un PDF, une photo ou votre tableau Excel. Vérifiez, c’est suivi. Ce qui demande votre décision remonte en premier, le reste avance seul.</p>
        </div>
        <picture className="lp-screen">
          <source media="(max-width: 699px)" srcSet="/accueil/tableau-telephone.webp" width={780} height={1240} />
          <img src="/accueil/tableau.webp" width={1680} height={1290} loading="lazy" alt="Le tableau de bord : total à encaisser, répartition des retards et liste des factures suivies." />
        </picture>
      </section>

      <section className="lp-law">
        <div className="lp-wrap">
          <h2>Il ne paie toujours pas&nbsp;? Depuis décembre 2026, vous pouvez vous passer du juge.</h2>
          <p>Une nouvelle procédure existe entre commerçants, pour les factures jamais contestées. Elle repose sur les preuves. Créancia les réunit dès la première relance.</p>
          <ol>
            <li><strong>Vous envoyez le dossier</strong>Facture, preuves de réception, relances et décompte partent en une fois chez le commissaire de justice.</li>
            <li><strong>Il somme votre client de payer</strong>Celui-ci a un mois pour régler ou contester. S’il conteste, il faudra passer par le tribunal.</li>
            <li><strong>Vous obtenez un ordre de payer</strong>Sans réponse, le greffe peut lui donner la force d’un jugement.</li>
          </ol>
          <p className="small">Pour les autres factures, Créancia vous indique la voie adaptée. Le commissaire de justice décide des suites à donner.</p>
        </div>
      </section>

      <section className="lp-wrap lp-price" aria-labelledby="prix">
        <div>
          <h2 id="prix">Gratuit pendant le lancement</h2>
          <p className="lp-amount"><span>Ensuite</span> <strong>29&nbsp;€</strong> <span>HT par mois, toutes fonctions comprises</span></p>
          <p>Aujourd’hui, vous utilisez toutes les fonctions sans carte bancaire. Vous serez prévenu avant la fin du lancement, et rien ne sera facturé sans votre accord. Les recommandés que vous faites poster et les frais du commissaire de justice, s’il intervient, sont à part.</p>
          <Start />
        </div>
        <ul className="checklist">
          {['Aucune commission sur l’argent encaissé', 'Vos clients paient sur votre compte', 'Aucun appel ni courrier dans votre dos', 'Pas d’engagement'].map((t) => (
            <li key={t} className="ok"><Icon name="check" /> {t}</li>
          ))}
        </ul>
      </section>

      <section className="lp-wrap lp-faq" aria-labelledby="questions">
        <h2 id="questions">Vos questions</h2>
        <div>
          {QUESTIONS.map(([q, a]) => (
            <details key={q}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </div>
      </section>

      <section className="lp-end">
        <div className="lp-wrap">
          <h2>Quelle facture vous reste en travers de la gorge&nbsp;?</h2>
          <p>Commencez par celle-là.</p>
          <Start>Ajouter ma première facture</Start>
        </div>
      </section>
    </div>
  );
}
