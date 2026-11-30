import { describe, expect, it } from 'vitest';
import { formatCommissionRetryNotice } from './commissionRecovery';

describe('commission retry notice', () => {
  it('clears the banner and refreshes when every pending update is acknowledged', () => {
    expect(formatCommissionRetryNotice({ processed: 3, failed: 0, errors: [] }))
      .toEqual({ warning: null, shouldRefresh: true });
  });

  it('does not request a refresh when nothing was processed', () => {
    expect(formatCommissionRetryNotice({ processed: 0, failed: 0, errors: [] }))
      .toEqual({ warning: null, shouldRefresh: false });
  });

  it('keeps the count and includes the underlying reason for stuck updates', () => {
    const notice = formatCommissionRetryNotice({
      processed: 1,
      failed: 2,
      errors: ['new row violates row-level security policy for table "doctor_commission_entries"']
    });

    expect(notice.warning).toBe(
      '2 doctor commission update(s) still need retry. new row violates row-level security policy for table "doctor_commission_entries"'
    );
    expect(notice.shouldRefresh).toBe(true);
  });

  it('collapses duplicate reasons so a stuck queue stays readable', () => {
    const notice = formatCommissionRetryNotice({
      processed: 0,
      failed: 4,
      errors: ['permission denied', 'permission denied', 'permission denied', 'permission denied']
    });

    expect(notice.warning).toBe('4 doctor commission update(s) still need retry. permission denied');
  });

  it('shortens very long database errors and ignores blank entries', () => {
    const notice = formatCommissionRetryNotice({
      processed: 0,
      failed: 1,
      errors: ['   ', 'x'.repeat(400)]
    });

    expect(notice.warning).not.toBeNull();
    expect(notice.warning).toContain('1 doctor commission update(s) still need retry. ');
    expect(notice.warning!.length).toBeLessThan(320);
    expect(notice.warning).toContain('...');
    expect(notice.warning).not.toContain('  ');
  });

  it('still reports failures without any reason', () => {
    expect(formatCommissionRetryNotice({ processed: 0, failed: 1, errors: null }))
      .toEqual({ warning: '1 doctor commission update(s) still need retry.', shouldRefresh: false });
  });
});
