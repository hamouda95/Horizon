import { displayText } from '../lib/text';

// Ce qui remplace la page tant qu'aucun foyer n'est chargé : attente, erreur à réessayer, ou création du foyer.

export default function HouseholdGate({
  loading,
  failed,
  onRetry,
  onCreate,
}: {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onCreate: () => void;
}) {
  if (loading)
    return (
      <div className="card taxonomy-empty" role="status">
        Chargement de votre foyer…
      </div>
    );
  return (
    <div className="card taxonomy-empty">
      <p>
        {displayText(
          failed
            ? 'Vos données n’ont pas pu être chargées. Rien n’est perdu.'
            : 'Créez votre foyer pour suivre vos comptes, votre budget et vos prévisions.',
        )}
      </p>
      <button type="button" className="primary" onClick={failed ? onRetry : onCreate}>
        {failed ? 'Réessayer' : 'Créer mon foyer'}
      </button>
    </div>
  );
}
