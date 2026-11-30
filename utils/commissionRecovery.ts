export interface CommissionRetryOutcome {
  processed: number;
  failed: number;
  errors?: string[] | null;
}

export interface CommissionRetryNotice {
  warning: string | null;
  shouldRefresh: boolean;
}

const MAX_ERROR_LENGTH = 240;

const shortenError = (message: string): string =>
  message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH - 3)}...` : message;

/**
 * Converts a pending-commission retry result into the MLS banner text.
 * A null warning means every pending update was acknowledged and the banner
 * should disappear. Repeated reasons are collapsed so a stuck queue does not
 * repeat the same Postgres error once per patient.
 */
export const formatCommissionRetryNotice = (outcome: CommissionRetryOutcome): CommissionRetryNotice => {
  const processed = Math.max(0, Number(outcome.processed) || 0);
  const failed = Math.max(0, Number(outcome.failed) || 0);
  const errors = Array.from(new Set(
    (outcome.errors || [])
      .map((error) => shortenError(String(error || '').trim()))
      .filter(Boolean)
  ));

  if (failed <= 0) return { warning: null, shouldRefresh: processed > 0 };

  const detail = errors.slice(0, 2).join(' ');
  return {
    warning: `${failed} doctor commission update(s) still need retry.${detail ? ` ${detail}` : ''}`,
    shouldRefresh: processed > 0
  };
};
