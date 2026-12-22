/**
 * The credits ledger's row types, as words.
 *
 * The server stores a type as a machine string (`voip_hold_release`). Showing it raw reads
 * as a bug, so every type the server writes has a label, and a type this build has never
 * heard of reads as "Other" rather than as a key.
 */
export const LEDGER_TYPES = [
  'purchase',
  'subscription_grant',
  'gift',
  'recording',
  'transcription',
  'translation',
  'ai_report',
  'voip_call',
  'voip_hold',
  'voip_hold_release',
  'voip_overage',
  'voip_number_purchase',
  'voip_number_renewal',
] as const;

/** Translation key for a ledger row type. Never returns a key that is not in the catalogue. */
export function ledgerTypeKey(type: string): string {
  return (LEDGER_TYPES as readonly string[]).includes(type)
    ? `credits.ledgerType.${type}`
    : 'credits.ledgerType.other';
}
