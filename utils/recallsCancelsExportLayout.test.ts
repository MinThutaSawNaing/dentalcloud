import { describe, expect, it } from 'vitest';
import { EXCEL_HEADER_ROW_HEIGHT_POINTS, LATE_NO_SHOW_EXCEL_COLUMN_WIDTHS, LATE_NO_SHOW_EXCEL_HEADERS, RECALLS_CANCELS_EXCEL_COLUMN_WIDTHS, RECALLS_CANCELS_EXCEL_HEADERS } from './excelExport';
import { LATE_NO_SHOW_PDF_COLUMN_WIDTHS, LATE_NO_SHOW_PDF_HEADERS, RECALLS_CANCELS_PDF_COLUMN_WIDTHS, RECALLS_CANCELS_PDF_HEADERS, RECALLS_CANCELS_PDF_TABLE_WIDTH } from './pdfExport';

describe('recalls and cancels export layout', () => {
  it('gives every PDF column an explicit width within the A4 landscape table area', () => {
    expect(RECALLS_CANCELS_PDF_COLUMN_WIDTHS).toHaveLength(RECALLS_CANCELS_PDF_HEADERS.length);
    expect(RECALLS_CANCELS_PDF_COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0)).toBe(RECALLS_CANCELS_PDF_TABLE_WIDTH);
    expect(RECALLS_CANCELS_PDF_TABLE_WIDTH).toBeLessThanOrEqual(269);
    expect(RECALLS_CANCELS_PDF_HEADERS).toEqual(expect.arrayContaining(['Status', 'Done date']));
  });

  it('uses concise, non-wrapping Excel headers with fixed compact dimensions', () => {
    expect(RECALLS_CANCELS_EXCEL_HEADERS).toEqual(RECALLS_CANCELS_PDF_HEADERS);
    expect(RECALLS_CANCELS_EXCEL_COLUMN_WIDTHS).toHaveLength(RECALLS_CANCELS_EXCEL_HEADERS.length);
    expect(EXCEL_HEADER_ROW_HEIGHT_POINTS).toBe(20);
  });

  it('fits the requested late no-show fields in both exports', () => {
    expect(LATE_NO_SHOW_EXCEL_HEADERS).toEqual([
      'Recall Date (TCA Date)', 'Last Visited Date', 'Pt Name', 'Phone', 'Address', 'Dentist', 'Remark'
    ]);
    expect(LATE_NO_SHOW_EXCEL_COLUMN_WIDTHS).toHaveLength(LATE_NO_SHOW_EXCEL_HEADERS.length);
    expect(LATE_NO_SHOW_PDF_HEADERS).toHaveLength(LATE_NO_SHOW_EXCEL_HEADERS.length);
    expect(LATE_NO_SHOW_PDF_COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0)).toBe(RECALLS_CANCELS_PDF_TABLE_WIDTH);
  });
});
