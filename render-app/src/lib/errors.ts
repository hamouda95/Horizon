import { loanErrorMessage } from '../features/loans/loan-corrections';

// Une seule façon de dire qu'une action a échoué : une phrase française, jamais le message technique du serveur.

/** Refus du serveur que l'on peut expliquer ; les autres prennent la phrase de l'écran concerné. */
const known: [RegExp, string][] = [
  [/invitation is invalid or expired/i, 'Cette invitation n’est plus valable. Demandez un nouveau lien.'],
  [/invitation has already been used/i, 'Cette invitation a déjà servi. Demandez un nouveau lien.'],
  [/already own this household/i, 'Ce foyer est déjà le vôtre.'],
  [/sent to a different email/i, 'Cette invitation est destinée à une autre adresse e-mail.'],
  [/maximum number of active invitations/i, 'Trop d’invitations en attente : révoquez-en une d’abord.'],
  [/only the (?:household )?owner/i, 'Seul le propriétaire du foyer peut faire cette action.'],
  [
    /account owner permission|not owned by this user|not yours|only your manual accounts/i,
    'Seule la personne qui a ajouté ce compte peut faire cette action.',
  ],
  [
    /correct the account types first/i,
    'Ces comptes n’ont pas le même type ou la même devise. Corrigez-les d’abord.',
  ],
  [
    /settle bills|bill settlements|from its bill|bill link/i,
    'Cette opération règle une échéance : détachez-la d’abord dans « Échéances ».',
  ],
  [
    /operations are not the same/i,
    'Ces deux opérations ne correspondent pas : montant, sens ou date diffèrent.',
  ],
  [
    /missing or inaccessible|operation inaccessible/i,
    'Certaines opérations ont été supprimées entre-temps. Actualisez la page.',
  ],
  [/matching all selected operations/i, 'Cette catégorie ne convient pas à toutes les opérations choisies.'],
  [
    /household main currency|matching eur account|euro account/i,
    'Ce compte n’est pas dans la devise du foyer.',
  ],
  [/negative balance/i, 'Une dette se saisit avec un solde négatif.'],
  [/must be nonnegative/i, 'Ce type de compte ne peut pas avoir un solde négatif.'],
  [/email not confirmed/i, 'Confirmez d’abord votre adresse avec le lien reçu par e-mail.'],
  [/already registered/i, 'Un compte existe déjà avec cette adresse. Connectez-vous.'],
  [/rate limit|too many requests/i, 'Trop de tentatives. Patientez quelques minutes, puis réessayez.'],
  [/weak|pwned|known to be/i, 'Ce mot de passe est trop courant. Choisissez-en un autre.'],
  [/different from the old password/i, 'Choisissez un mot de passe différent de l’ancien.'],
];
const looksFrench = (text: string) =>
  /[àâçéèêëîïôùûœ’«]|\b(?:le|la|les|un|une|des|du|ne|pas|vous|votre|foyer|compte|requise?|choisissez|montant|saisie|introuvable|impossible|indisponibles?|double)\b/i.test(
    text,
  );

export function errorMessage(
  error: unknown,
  fallback = 'La demande n’a pas abouti. Vérifiez votre connexion, puis réessayez.',
): string {
  const { message = '', code = '' } = (error || {}) as { message?: string; code?: string | number };
  if (!message) return fallback;
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message))
    return 'Connexion impossible. Vérifiez votre réseau, puis réessayez.';
  if (code === '57014' || /timeout|timed out/i.test(message))
    return 'Le serveur a mis trop de temps à répondre. Réessayez dans un instant.';
  if (/jwt|refresh token|not authenticated|authentication required/i.test(message))
    return 'Votre session a expiré. Reconnectez-vous.';
  const match = known.find(([pattern]) => pattern.test(message));
  if (match) return match[1];
  const loan = loanErrorMessage({ message });
  if (loan !== message) return loan;
  if (looksFrench(message)) return message;
  // Nos propres messages courts (« Montant illisible ») n'ont pas de code ; ceux du serveur, si.
  return error instanceof Error && !(error instanceof TypeError) && !code && !('status' in error)
    ? message
    : fallback;
}
