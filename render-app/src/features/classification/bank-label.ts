import { hasNoCounterparty, labelSeparator } from './merchant-knowledge';

// Rend lisible un libellé bancaire anonyme. Certaines banques écrivent « VIR SEPA RECU » et rangent le nom du payeur
// et le motif dans une ligne de détail : on les ajoute, sous la forme « VIR SEPA RECU SOCIETE · MOTIF ».
// Le libellé d'origine reste intact dans la table des opérations bancaires.

const MAX_LABEL = 100;
/** Références techniques : longues suites de chiffres ou de caractères hexadécimaux. */
const withoutReferences = (value: string) =>
  value
    .replace(/&amp;/g, '&')
    .replace(/\b(?=(?:\w*\d){4})[0-9A-Z]{10,}\b/gi, ' ')
    .replace(/\b\d{6,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    // Ce qui reste d'une phrase coupée : « REGLEMENT DU », « COMMERCE / ».
    .replace(/(?:\s+(?:DU|DE|N)|[\s/:-]+)$/i, '')
    .replace(/^[\s/:-]+/, '')
    .trim();
/** Valeur d'un champ « /DE … /MOTIF … », jusqu'au champ suivant même s'il est tronqué. */
const field = (detail: string, name: string) =>
  withoutReferences(detail.match(new RegExp(`/${name}\\b(.*?)(?=\\s/[A-Z]*(?:\\s|$)|$)`))?.[1] || '');
/** Motif rempli par la banque elle-même : il n'apprend rien. */
const emptyReason = /^(?:virement (?:de|vers)\b.*|envoye depuis .*|sent from .*|[^a-z]*)$/i;

/** Libellé à afficher et à classer. Sans détail exploitable, ou si le libellé nomme déjà quelqu'un, il ne change pas. */
export function readableBankLabel(label: string, detail: string | null | undefined): string {
  const text = (detail || '').trim();
  if (!text || !hasNoCounterparty(label)) return label;
  let name = '',
    reason = '';
  if (/^\/(?:DE|MOTIF|BEN)\b/.test(text)) {
    name = field(text, 'DE') || field(text, 'BEN');
    reason = field(text, 'MOTIF');
    if (emptyReason.test(reason)) reason = '';
  } else if (/^DU \d{6}\s/.test(text)) {
    // Paiement par carte : « DU 071025 COMMERCE VILLE   CARTE 4974… ».
    name = withoutReferences(text.replace(/^DU \d{6}\s+/, '').replace(/\s+CARTE\s+\w+.*$/, ''));
  } else if (/\bPRLV\b/i.test(label)) {
    name = withoutReferences(text.replace(/\s+(?:ECH|MDT|ID EMETTEUR)\/.*$/, ''));
  }
  if (!/[a-z]{2}/i.test(name + reason)) return label;
  return `${label} ${name}${reason ? labelSeparator + reason : ''}`
    .replace(/\s+/g, ' ')
    .slice(0, MAX_LABEL)
    .trim();
}
