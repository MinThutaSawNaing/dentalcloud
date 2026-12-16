import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency } from './currency';
import { groupMonthlyReportDetailRows, monthlyReportFilename, type MonthlyReport, type MonthlyReportGroup, type MonthlyReportMetadata, type MonthlyReportPaymentBreakdown } from './monthlyReport';

const percentage = (value: number): string => `${(value * 100).toFixed(1)}%`;
const generatedLabel = (date: Date): string => date.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

const paymentHeaders = ['Activity Date', 'Patient Name', 'Banking', 'Cash', 'Other Methods', 'Method Unassigned',
  'Treatment Payments', 'Service Charges', 'Other Receipts', 'Total Receipts'];
const paymentNote = 'Banking, Cash, Other Methods and Method Unassigned add up to Treatment Payments. Method Unassigned includes missing method data or amounts that cannot be separated from charges on mixed receipts.';

const paymentAmounts = (breakdown: MonthlyReportPaymentBreakdown, receipts: number) => [
  breakdown.banking, breakdown.cash, breakdown.otherMethods, breakdown.unassigned, breakdown.treatment,
  breakdown.serviceCharges, breakdown.otherReceipts, receipts
];

const paymentDetail = (rows: ReturnType<typeof groupMonthlyReportDetailRows>) => rows.flatMap(row =>
  row.paymentBreakdown ? [[row.date, row.patientName, ...paymentAmounts(row.paymentBreakdown, row.payment)]] : []
);

const addPdfFooter = (doc: jsPDF, metadata: MonthlyReportMetadata) => {
  const drawingDoc = doc as any;
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    drawingDoc.setDrawColor(226, 232, 240);
    drawingDoc.line(14, doc.internal.pageSize.height - 13, doc.internal.pageSize.width - 14, doc.internal.pageSize.height - 13);
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`${metadata.locationName} | ${metadata.dateFrom} to ${metadata.dateTo} | Production-based profitability`, 14, doc.internal.pageSize.height - 8);
    doc.text(`Page ${page} of ${pageCount}`, doc.internal.pageSize.width - 14, doc.internal.pageSize.height - 8, { align: 'right' });
  }
};

const addPdfGroupTable = (doc: jsPDF, title: string, groups: MonthlyReportGroup[], startY: number, metadata: MonthlyReportMetadata) => {
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 14, startY);
  autoTable(doc, {
    startY: startY + 4,
    head: [['Category', 'Treatments', 'Patients', 'Treatment Charges', 'Allocated Payment', 'Total Expenses', 'Net Profit', 'Margin']],
    body: groups.slice(0, 15).map(group => [
      group.name, String(group.treatments), String(group.patients), formatCurrency(group.production, metadata.currency),
      formatCurrency(group.payment, metadata.currency), formatCurrency(group.totalCost, metadata.currency),
      formatCurrency(group.netProfit, metadata.currency), percentage(group.netMargin)
    ]),
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 7, fontStyle: 'bold' },
    bodyStyles: { fontSize: 7, textColor: [51, 65, 85] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14, bottom: 18 }
  });
};

export const exportMonthlyReportToPDF = (report: MonthlyReport, metadata: MonthlyReportMetadata) => {
  const generatedAt = metadata.generatedAt || new Date();
  const hasPeriodReceipts = report.summary.periodCollected !== undefined;
  const detailRows = groupMonthlyReportDetailRows(report.detailRows || report.rows);
  const paymentOnlyRows = detailRows.filter(row => row.isPaymentOnly);
  const paymentOnlyPatientCount = report.summary.paymentOnlyPatientCount
    ?? new Set(paymentOnlyRows.map(row => row.patientId).filter(Boolean)).size;
  const paymentOnlyCollected = report.summary.paymentOnlyCollected
    ?? Math.round(paymentOnlyRows.reduce((sum, row) => sum + row.payment, 0) * 100) / 100;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3', compress: true } as any);
  const drawingDoc = doc as any;
  const width = doc.internal.pageSize.width;

  drawingDoc.setFillColor(15, 23, 42);
  drawingDoc.rect(0, 0, width, 38, 'F');
  doc.setFontSize(21);
  doc.setTextColor(255, 255, 255);
  doc.text('Monthly Treatment & Profitability Report', 14, 17);
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(`${metadata.locationName}  |  ${metadata.dateFrom} to ${metadata.dateTo}  |  ${metadata.currency}`, 14, 27);
  doc.text(`Generated ${generatedLabel(generatedAt)}`, width - 14, 27, { align: 'right' });

  const cards = [
    ['Treatments', String(report.summary.treatmentCount)],
    ['Patients', String(report.summary.patientCount)],
    ['Production', formatCurrency(report.summary.production, metadata.currency)],
    [hasPeriodReceipts ? 'Period Receipts' : 'Allocated Payment', formatCurrency(report.summary.periodCollected ?? report.summary.payment, metadata.currency)],
    ['Total Expenses', formatCurrency(report.summary.totalCost, metadata.currency)],
    ['Net Profit', formatCurrency(report.summary.netProfit, metadata.currency)],
    ['Net Margin', percentage(report.summary.netMargin)],
    ['Treatment Collection Rate', percentage(report.summary.collectionRate)]
  ];
  const cardWidth = (width - 28 - 7 * 3) / 8;
  cards.forEach(([label, value], index) => {
    const x = 14 + index * (cardWidth + 3);
    drawingDoc.setFillColor(index === 5 ? 236 : 248, index === 5 ? 253 : 250, index === 5 ? 245 : 252);
    drawingDoc.setDrawColor(index === 5 ? 167 : 226, index === 5 ? 243 : 232, index === 5 ? 208 : 240);
    drawingDoc.roundedRect(x, 44, cardWidth, 20, 2, 2, 'FD');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label.toUpperCase(), x + 3, 50);
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    drawingDoc.text(value, x + 3, 59, { maxWidth: cardWidth - 6 });
  });

  autoTable(doc, {
    startY: 71,
    head: [['Activity Date', 'Pt Name', 'Age', 'Phone', 'City', 'Township', 'Pt Type', 'Treatment', 'Dentist / Doctor', 'Treatment Charges', hasPeriodReceipts && report.detailRows ? 'Period Receipts' : 'Allocated Payment', 'Closing Treatment Balance', 'Lab Cost', 'Material Cost', 'Special Doctor Cost', 'Doctor Commission', 'Total Expenses', 'Net Profit']],
    body: detailRows.length ? detailRows.map(row => [
      row.date, row.patientName, row.age === null ? '-' : String(row.age), row.phone, row.city, row.township, row.patientType,
      row.treatment, row.doctor, formatCurrency(row.cost, metadata.currency), formatCurrency(row.payment, metadata.currency),
      formatCurrency(row.balance, metadata.currency), formatCurrency(row.labCost, metadata.currency), formatCurrency(row.materialCost, metadata.currency),
      formatCurrency(row.specialDoctorCost, metadata.currency), formatCurrency(row.doctorCost, metadata.currency), formatCurrency(row.totalCost, metadata.currency), formatCurrency(row.netProfit, metadata.currency)
    ]) : [['No treatments or payments were recorded in this period.', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']],
    theme: 'grid',
    headStyles: { fillColor: [79, 70, 229], textColor: 255, fontSize: 6, fontStyle: 'bold', halign: 'center', valign: 'middle' },
    bodyStyles: { fontSize: 5.8, textColor: [30, 41, 59], cellPadding: 1.5, valign: 'middle' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 18 }, 1: { cellWidth: 25 }, 2: { cellWidth: 9, halign: 'center' }, 3: { cellWidth: 20 },
      4: { cellWidth: 16 }, 5: { cellWidth: 18 }, 6: { cellWidth: 17 }, 7: { cellWidth: 29 }, 8: { cellWidth: 23 },
      9: { halign: 'right' }, 10: { halign: 'right' }, 11: { halign: 'right' }, 12: { halign: 'right' },
      13: { halign: 'right' }, 14: { halign: 'right' }, 15: { halign: 'right' }, 16: { halign: 'right' }, 17: { halign: 'right' }
    },
    didParseCell: hook => {
      if (hook.section === 'body') {
        const row = detailRows[hook.row.index];
        if (row?.isPaymentOnly) {
          hook.cell.styles.fillColor = [238, 242, 255];
          if (hook.column.index === 7) {
            hook.cell.styles.textColor = [67, 56, 202];
            hook.cell.styles.fontStyle = 'bold';
          }
        }
        if (hook.column.index === 17 && row?.netProfit < 0) {
          hook.cell.styles.textColor = [190, 24, 93];
          hook.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { left: 8, right: 8, bottom: 18 }
  });

  if (report.summary.paymentBreakdown) {
    doc.addPage();
    doc.setFontSize(18);
    doc.setTextColor(15, 23, 42);
    doc.text('Payment Breakdown', 14, 20);
    doc.setFontSize(8);
    doc.text(paymentNote, 14, 28);
    autoTable(doc, {
      startY: 35,
      head: [paymentHeaders],
      body: paymentDetail(detailRows).map(([date, patient, ...amounts]) => [
        String(date), String(patient), ...amounts.map(value => formatCurrency(Number(value), metadata.currency))
      ]),
      foot: [['REPORT TOTAL', '', ...paymentAmounts(report.summary.paymentBreakdown, report.summary.periodCollected ?? 0)
        .map(value => formatCurrency(value, metadata.currency))]],
      showFoot: 'lastPage',
      theme: 'striped',
      headStyles: { fillColor: [79, 70, 229], fontSize: 8 },
      footStyles: { fillColor: [30, 41, 59], fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      columnStyles: Object.fromEntries(paymentHeaders.slice(2).map((_, index) => [index + 2, { halign: 'right' }])),
      margin: { left: 14, right: 14, bottom: 18 }
    });
  }

  if (paymentOnlyRows.length > 0) {
    const afterPaymentY = report.summary.paymentBreakdown ? Number((doc as any).lastAutoTable?.finalY || 85) : doc.internal.pageSize.height;
    const needsNewPage = !report.summary.paymentBreakdown || afterPaymentY > doc.internal.pageSize.height - 75;
    if (needsNewPage) doc.addPage();
    const startY = needsNewPage ? 20 : afterPaymentY + 14;
    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text('Balance / Payment-Only Patients (No Treatment in Period)', 14, startY);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Patients who made balance/installment or other payments in these dates without a treatment in this period. Already included in Period Receipts and the main activity table above.',
      14,
      startY + 6
    );
    autoTable(doc, {
      startY: startY + 11,
      head: [['Activity Date', 'Pt Name', 'Age', 'Phone', 'City', 'Township', 'Pt Type', 'Payment Type', 'Dentist / Doctor', 'Period Receipts']],
      body: paymentOnlyRows.map(row => [
        row.date, row.patientName, row.age === null ? '-' : String(row.age), row.phone, row.city, row.township,
        row.patientType, row.treatment, row.doctor, formatCurrency(row.payment, metadata.currency)
      ]),
      foot: [[
        'SUBTOTAL',
        `${paymentOnlyPatientCount} ${paymentOnlyPatientCount === 1 ? 'patient' : 'patients'}`,
        '', '', '', '', '', '', '',
        formatCurrency(paymentOnlyCollected, metadata.currency)
      ]],
      showFoot: 'lastPage',
      theme: 'striped',
      headStyles: { fillColor: [67, 56, 202], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
      footStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
      bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
      columnStyles: { 2: { halign: 'center' }, 9: { halign: 'right' } },
      margin: { left: 14, right: 14, bottom: 18 }
    });
  }

  doc.addPage();
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text('Performance Analysis', 14, 20);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Ranked by treatment production. Top 15 categories are shown in each section.', 14, 28);
  doc.text('Treatment Collection Rate = payments allocated to report treatments through the end date / treatment charges; not period receipts / charges.', 14, 33);
  doc.text('Period receipts include all payments collected in the selected dates (including prior-treatment balance payments and medicine/service fees). Closing balances are report-treatment receivables.', 14, 38);
  addPdfGroupTable(doc, 'Treatment Performance', report.byTreatment, 46, metadata);
  const firstEnd = Number((doc as any).lastAutoTable?.finalY || 85);
  addPdfGroupTable(doc, 'Clinician Performance', report.byDoctor, firstEnd + 10, metadata);
  const secondEnd = Number((doc as any).lastAutoTable?.finalY || 145);
  if (secondEnd > doc.internal.pageSize.height - 65) doc.addPage();
  addPdfGroupTable(doc, 'Patient Type Performance', report.byPatientType, secondEnd > doc.internal.pageSize.height - 65 ? 20 : secondEnd + 10, metadata);

  addPdfFooter(doc, metadata);
  doc.save(monthlyReportFilename(metadata, 'pdf'));
};

const currencyFormat = (currency: MonthlyReportMetadata['currency']) => currency === 'MMK' ? '#,##0" Ks"' : '$#,##0.00';

const EXCEL_COLORS = {
  navy: '0F172A',
  slate: '334155',
  muted: '64748B',
  border: 'CBD5E1',
  indigo: '4F46E5',
  stripe: 'F8FAFC',
  total: 'E2E8F0',
  white: 'FFFFFF',
  profit: '166534',
  profitSoft: 'DCFCE7',
  loss: 'B91C1C',
  lossSoft: 'FEE2E2'
} as const;

const excelBorder = (style: 'thin' | 'medium' = 'thin', color: string = EXCEL_COLORS.border) => ({
  top: { style, color: { rgb: color } },
  bottom: { style, color: { rgb: color } },
  left: { style, color: { rgb: color } },
  right: { style, color: { rgb: color } }
});

const fill = (rgb: string) => ({ patternType: 'solid', fgColor: { rgb } });

const applyCellStyle = (worksheet: any, address: string, style: Record<string, unknown>) => {
  const cell = worksheet[address] || (worksheet[address] = { t: 's', v: '' });
  cell.s = { ...(cell.s || {}), ...style };
};

const applyRangeStyle = (XLSX: any, worksheet: any, range: string, style: Record<string, unknown>) => {
  const decoded = XLSX.utils.decode_range(range);
  for (let row = decoded.s.r; row <= decoded.e.r; row += 1) {
    for (let column = decoded.s.c; column <= decoded.e.c; column += 1) {
      applyCellStyle(worksheet, XLSX.utils.encode_cell({ r: row, c: column }), style);
    }
  }
};

const styleReportBanner = (XLSX: any, worksheet: any, lastColumn: string) => {
  applyRangeStyle(XLSX, worksheet, `A1:${lastColumn}1`, {
    fill: fill(EXCEL_COLORS.navy),
    font: { name: 'Calibri', sz: 16, bold: true, color: { rgb: EXCEL_COLORS.white } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: excelBorder('medium', EXCEL_COLORS.navy)
  });
  applyRangeStyle(XLSX, worksheet, `A2:${lastColumn}2`, {
    fill: fill(EXCEL_COLORS.slate),
    font: { name: 'Calibri', sz: 10, color: { rgb: EXCEL_COLORS.white } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: excelBorder('thin', EXCEL_COLORS.slate)
  });
};

const styleTable = (
  XLSX: any,
  worksheet: any,
  headerRow: number,
  dataRowCount: number,
  totalRow: number,
  lastColumn: string,
  numericColumns: number[],
  centeredColumns: number[] = []
) => {
  applyRangeStyle(XLSX, worksheet, `A${headerRow}:${lastColumn}${headerRow}`, {
    fill: fill(EXCEL_COLORS.indigo),
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: EXCEL_COLORS.white } },
    alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
    border: excelBorder('medium', EXCEL_COLORS.indigo)
  });

  for (let row = headerRow + 1; row <= headerRow + dataRowCount; row += 1) {
    applyRangeStyle(XLSX, worksheet, `A${row}:${lastColumn}${row}`, {
      fill: fill((row - headerRow) % 2 === 0 ? EXCEL_COLORS.stripe : EXCEL_COLORS.white),
      font: { name: 'Calibri', sz: 10, color: { rgb: EXCEL_COLORS.slate } },
      alignment: { vertical: 'center', horizontal: 'left' },
      border: excelBorder()
    });
  }

  applyRangeStyle(XLSX, worksheet, `A${totalRow}:${lastColumn}${totalRow}`, {
    fill: fill(EXCEL_COLORS.total),
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: EXCEL_COLORS.navy } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: excelBorder('medium', EXCEL_COLORS.slate)
  });

  for (let row = headerRow + 1; row <= totalRow; row += 1) {
    numericColumns.forEach(column => {
      applyCellStyle(worksheet, XLSX.utils.encode_cell({ r: row - 1, c: column }), {
        alignment: { vertical: 'center', horizontal: 'right' }
      });
    });
    centeredColumns.forEach(column => {
      applyCellStyle(worksheet, XLSX.utils.encode_cell({ r: row - 1, c: column }), {
        alignment: { vertical: 'center', horizontal: 'center' }
      });
    });
  }
};

const styleProfitCell = (worksheet: any, address: string, value: number, bold = false) => {
  applyCellStyle(worksheet, address, {
    fill: fill(value < 0 ? EXCEL_COLORS.lossSoft : EXCEL_COLORS.profitSoft),
    font: { name: 'Calibri', sz: 10, bold, color: { rgb: value < 0 ? EXCEL_COLORS.loss : EXCEL_COLORS.profit } },
    alignment: { vertical: 'center', horizontal: 'right' },
    border: excelBorder()
  });
};

const setNumberFormat = (XLSX: any, worksheet: any, rowFrom: number, rowTo: number, columns: number[], format: string) => {
  for (let row = rowFrom; row <= rowTo; row += 1) {
    columns.forEach(column => {
      const cell = worksheet[XLSX.utils.encode_cell({ r: row - 1, c: column })];
      if (cell?.t === 'n') cell.z = format;
    });
  }
};

const reportSubtitle = (metadata: MonthlyReportMetadata) => (
  `${metadata.locationName} | ${metadata.dateFrom} to ${metadata.dateTo} | Currency: ${metadata.currency}`
);

const configureTableSheet = (
  worksheet: any,
  headerRow: number,
  dataRowCount: number,
  lastColumn: string,
  columnWidths: number[]
) => {
  const lastDataRow = Math.max(headerRow, headerRow + dataRowCount);
  worksheet['!cols'] = columnWidths.map(wch => ({ wch }));
  worksheet['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 8 }, { hpt: 24 }];
  worksheet['!autofilter'] = { ref: `A${headerRow}:${lastColumn}${lastDataRow}` };
  worksheet['!freeze'] = {
    xSplit: 0,
    ySplit: headerRow,
    topLeftCell: `A${headerRow + 1}`,
    activePane: 'bottomLeft',
    state: 'frozen'
  };
};

export const buildMonthlyReportExcelWorkbook = async (report: MonthlyReport, metadata: MonthlyReportMetadata) => {
  const XLSX = await import('xlsx-js-style');
  const workbook = XLSX.utils.book_new();
  const generatedAt = metadata.generatedAt || new Date();
  const currency = currencyFormat(metadata.currency);
  const hasPeriodReceipts = report.summary.periodCollected !== undefined;
  const groupedDetailRows = groupMonthlyReportDetailRows(report.detailRows || report.rows);
  const paymentOnlyRows = groupedDetailRows.filter(row => row.isPaymentOnly);
  const paymentOnlyPatientCount = report.summary.paymentOnlyPatientCount
    ?? new Set(paymentOnlyRows.map(row => row.patientId).filter(Boolean)).size;
  const paymentOnlyCollected = report.summary.paymentOnlyCollected
    ?? Math.round(paymentOnlyRows.reduce((sum, row) => sum + row.payment, 0) * 100) / 100;
  workbook.Props = {
    Title: 'Monthly Treatment & Profitability Report',
    Subject: `${metadata.locationName} | ${metadata.dateFrom} to ${metadata.dateTo}`,
    Author: 'Dental Cloud',
    CreatedDate: generatedAt
  };

  const summaryRows: Array<Array<string | number>> = [
    ['MONTHLY TREATMENT & PROFITABILITY REPORT', '', '', '', '', '', '', ''],
    [reportSubtitle(metadata), '', '', '', '', '', '', ''],
    [`Generated ${generatedLabel(generatedAt)}`, '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['REPORT VOLUME', '', '', 'REVENUE & COLLECTIONS', '', '', 'COSTS & PROFITABILITY', ''],
    ['Treatments Performed', report.summary.treatmentCount, '', 'Treatment Charges', report.summary.production, '', 'Material Cost', report.summary.materialCost],
    ['Distinct Patients', report.summary.patientCount, '', hasPeriodReceipts ? 'Period Receipts' : 'Allocated Treatment Payment', report.summary.periodCollected ?? report.summary.payment, '', 'Lab Cost', report.summary.labCost],
    [hasPeriodReceipts ? 'Payment-Only Patients' : '', hasPeriodReceipts ? paymentOnlyPatientCount : '', '', 'Closing Treatment Balance', report.summary.balance, '', 'Special Doctor Cost', report.summary.specialDoctorCost],
    [hasPeriodReceipts ? 'Payment-Only Receipts' : '', hasPeriodReceipts ? paymentOnlyCollected : '', '', 'Treatment Collection Rate', report.summary.collectionRate, '', 'Doctor Commission', report.summary.doctorCost],
    ['', '', '', 'Allocated Treatment Payment', report.summary.payment, '', 'Total Expenses', report.summary.totalCost],
    ['', '', '', '', '', '', 'Net Profit', report.summary.netProfit],
    ['', '', '', '', '', '', 'Net Margin', report.summary.netMargin],
    ['', '', '', '', '', '', '', ''],
    ['REPORT DEFINITION', '', '', '', '', '', '', ''],
    ['Net Profit = Treatment Charges - Material Cost - Lab Cost - Special Doctor Cost - Doctor Commission. Unrelated operating expenses are excluded.', '', '', '', '', '', '', ''],
    [hasPeriodReceipts
      ? 'Period Receipts = full receipts received in the selected dates within the selected branch scope, including balance/installment payments for earlier treatments and medicine/service fees. Explicit links outside the loaded branch scope are excluded.'
      : 'Actual period receipts are unavailable in this treatment-only report. Payment values are allocations to report treatments, not full receipts.', '', '', '', '', '', '', ''],
    ['Allocated Treatment Payment and Treatment Collection Rate use payments applied to report treatments through the end date, including earlier receipts. Closing Treatment Balance is the unpaid amount for those treatments at the end date, not the patient account balance.', '', '', '', '', '', '', '']
  ];
  const summarySheet: any = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [24, 16, 4, 24, 18, 4, 24, 18].map(wch => ({ wch }));
  summarySheet['!rows'] = [{ hpt: 30 }, { hpt: 20 }, { hpt: 18 }, { hpt: 8 }, { hpt: 24 }];
  summarySheet['!merges'] = [
    XLSX.utils.decode_range('A1:H1'), XLSX.utils.decode_range('A2:H2'), XLSX.utils.decode_range('A3:H3'),
    XLSX.utils.decode_range('A5:B5'), XLSX.utils.decode_range('D5:E5'), XLSX.utils.decode_range('G5:H5'),
    XLSX.utils.decode_range('A14:H14'), XLSX.utils.decode_range('A15:H15'),
    XLSX.utils.decode_range('A16:H16'), XLSX.utils.decode_range('A17:H17')
  ];
  summarySheet['!freeze'] = { xSplit: 0, ySplit: 4, topLeftCell: 'A5', activePane: 'bottomLeft', state: 'frozen' };
  ['B9', 'E6', 'E7', 'E8', 'E10', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11'].forEach(address => {
    if (summarySheet[address]?.t === 'n') summarySheet[address].z = currency;
  });
  ['E9', 'H12'].forEach(address => {
    if (summarySheet[address]?.t === 'n') summarySheet[address].z = '0.0%';
  });
  styleReportBanner(XLSX, summarySheet, 'H');
  applyRangeStyle(XLSX, summarySheet, 'A3:H3', {
    fill: fill(EXCEL_COLORS.stripe),
    font: { name: 'Calibri', sz: 9, italic: true, color: { rgb: EXCEL_COLORS.muted } },
    alignment: { vertical: 'center', horizontal: 'left' }
  });
  ['A5:B5', 'D5:E5', 'G5:H5'].forEach(range => applyRangeStyle(XLSX, summarySheet, range, {
    fill: fill(EXCEL_COLORS.indigo),
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: EXCEL_COLORS.white } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: excelBorder('medium', EXCEL_COLORS.indigo)
  }));
  ['A6:B12', 'D6:E12', 'G6:H12'].forEach(range => applyRangeStyle(XLSX, summarySheet, range, {
    fill: fill(EXCEL_COLORS.white),
    font: { name: 'Calibri', sz: 10, color: { rgb: EXCEL_COLORS.slate } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: excelBorder()
  }));
  ['B6', 'B7', 'B8', 'B9', 'E6', 'E7', 'E8', 'E9', 'E10', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12'].forEach(address => {
    applyCellStyle(summarySheet, address, { alignment: { vertical: 'center', horizontal: 'right' } });
  });
  styleProfitCell(summarySheet, 'H11', report.summary.netProfit, true);
  styleProfitCell(summarySheet, 'H12', report.summary.netProfit, true);
  applyRangeStyle(XLSX, summarySheet, 'A14:H14', {
    fill: fill(EXCEL_COLORS.total),
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: EXCEL_COLORS.navy } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: excelBorder('medium', EXCEL_COLORS.slate)
  });
  applyRangeStyle(XLSX, summarySheet, 'A15:H17', {
    fill: fill(EXCEL_COLORS.stripe),
    font: { name: 'Calibri', sz: 9, italic: true, color: { rgb: EXCEL_COLORS.slate } },
    alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
    border: excelBorder()
  });
  [14, 15, 16].forEach(row => { summarySheet['!rows'][row] = { hpt: 36 }; });
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Executive Summary');

  const detailHeaders = [
    'Activity Date', 'Patient Name', 'Age', 'Phone Number', 'City', 'Township', 'Patient Type', 'Treatment', 'Clinician',
    'Treatment Charges', hasPeriodReceipts && report.detailRows ? 'Period Receipts' : 'Allocated Treatment Payment', 'Closing Treatment Balance', 'Material Cost', 'Lab Cost', 'Special Doctor Cost', 'Doctor Commission',
    'Total Expenses', 'Net Profit', 'Net Margin'
  ];
  const detailData = groupedDetailRows.map(row => [
    row.date, row.patientName, row.age ?? '', row.phone, row.city, row.township, row.patientType, row.treatment, row.doctor,
    row.cost, row.payment, row.balance, row.materialCost, row.labCost, row.specialDoctorCost, row.doctorCost, row.totalCost, row.netProfit, row.netMargin
  ]);
  const detailRows: Array<Array<string | number>> = [
    ['TREATMENT DETAIL', ...Array(18).fill('')],
    [reportSubtitle(metadata), ...Array(18).fill('')],
    ['', ...Array(18).fill('')],
    detailHeaders,
    ...detailData,
    ['REPORT TOTAL', '', '', '', '', '', '', '', '', report.summary.production, report.summary.periodCollected ?? report.summary.payment, report.summary.balance,
      report.summary.materialCost, report.summary.labCost, report.summary.specialDoctorCost, report.summary.doctorCost, report.summary.totalCost, report.summary.netProfit, report.summary.netMargin]
  ];
  const detailSheet: any = XLSX.utils.aoa_to_sheet(detailRows);
  detailSheet['!merges'] = [XLSX.utils.decode_range('A1:S1'), XLSX.utils.decode_range('A2:S2')];
  configureTableSheet(detailSheet, 4, detailData.length, 'S', [15, 25, 8, 18, 18, 18, 18, 32, 24, 20, 19, 20, 16, 16, 18, 16, 16, 16, 14]);
  setNumberFormat(XLSX, detailSheet, 5, 5 + detailData.length, [9, 10, 11, 12, 13, 14, 15, 16, 17], currency);
  setNumberFormat(XLSX, detailSheet, 5, 5 + detailData.length, [18], '0.0%');
  styleReportBanner(XLSX, detailSheet, 'S');
  styleTable(XLSX, detailSheet, 4, detailData.length, 5 + detailData.length, 'S', [2, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18], [2]);
  groupedDetailRows.forEach((row, index) => styleProfitCell(detailSheet, `R${5 + index}`, row.netProfit));
  styleProfitCell(detailSheet, `R${5 + detailData.length}`, report.summary.netProfit, true);
  XLSX.utils.book_append_sheet(workbook, detailSheet, 'Treatment Detail');

  if (report.summary.paymentBreakdown) {
    const data = paymentDetail(groupedDetailRows);
    const totalRow = 5 + data.length;
    const numericColumns = paymentHeaders.slice(2).map((_, index) => index + 2);
    const sheet: any = XLSX.utils.aoa_to_sheet([
      ['PAYMENT BREAKDOWN'],
      [reportSubtitle(metadata)],
      [paymentNote],
      paymentHeaders,
      ...data,
      ['REPORT TOTAL', '', ...paymentAmounts(report.summary.paymentBreakdown, report.summary.periodCollected ?? 0)]
    ]);
    sheet['!merges'] = ['A1:J1', 'A2:J2', 'A3:J3'].map(range => XLSX.utils.decode_range(range));
    configureTableSheet(sheet, 4, data.length, 'J', [17, 25, 16, 16, 18, 20, 21, 19, 17, 17]);
    sheet['!rows'][2] = { hpt: 27 };
    setNumberFormat(XLSX, sheet, 5, totalRow, numericColumns, currency);
    styleReportBanner(XLSX, sheet, 'J');
    applyCellStyle(sheet, 'A3', { alignment: { wrapText: true, vertical: 'center' } });
    styleTable(XLSX, sheet, 4, data.length, totalRow, 'J', numericColumns);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Payment Breakdown');
  }

  if (paymentOnlyRows.length > 0) {
    const balanceOnlyHeaders = [
      'Activity Date', 'Patient Name', 'Age', 'Phone Number', 'City', 'Township', 'Patient Type',
      'Payment Type', 'Clinician', 'Period Receipts'
    ];
    const balanceOnlyData = paymentOnlyRows.map(row => [
      row.date, row.patientName, row.age ?? '', row.phone, row.city, row.township, row.patientType,
      row.treatment, row.doctor, row.payment
    ]);
    const totalRow = 5 + balanceOnlyData.length;
    const sheet: any = XLSX.utils.aoa_to_sheet([
      ['BALANCE / PAYMENT-ONLY PATIENTS (NO TREATMENT IN PERIOD)'],
      [reportSubtitle(metadata)],
      ['Patients who made balance/installment or other payments in these dates without a treatment in this period. Already included in Period Receipts and Treatment Detail.'],
      balanceOnlyHeaders,
      ...balanceOnlyData,
      ['SUBTOTAL', `${paymentOnlyPatientCount} ${paymentOnlyPatientCount === 1 ? 'patient' : 'patients'}`, '', '', '', '', '', '', '', paymentOnlyCollected]
    ]);
    sheet['!merges'] = ['A1:J1', 'A2:J2', 'A3:J3'].map(range => XLSX.utils.decode_range(range));
    configureTableSheet(sheet, 4, balanceOnlyData.length, 'J', [15, 25, 8, 18, 18, 18, 18, 26, 24, 20]);
    sheet['!rows'][2] = { hpt: 27 };
    setNumberFormat(XLSX, sheet, 5, totalRow, [9], currency);
    styleReportBanner(XLSX, sheet, 'J');
    applyCellStyle(sheet, 'A3', { alignment: { wrapText: true, vertical: 'center' } });
    styleTable(XLSX, sheet, 4, balanceOnlyData.length, totalRow, 'J', [2, 9], [2]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Balance-Only Payments');
  }

  const appendGroupSheet = (name: string, title: string, categoryHeader: string, groups: MonthlyReportGroup[]) => {
    const groupData = groups.map(group => [
      group.name, group.treatments, group.patients, group.production, group.payment, group.totalCost, group.netProfit, group.netMargin
    ]);
    const rows: Array<Array<string | number>> = [
      [title, '', '', '', '', '', '', ''],
      [reportSubtitle(metadata), '', '', '', '', '', '', ''],
      ['', '', '', '', '', '', '', ''],
      [categoryHeader, 'Treatments', 'Distinct Patients', 'Treatment Charges', 'Allocated Treatment Payment', 'Total Expenses', 'Net Profit', 'Net Margin'],
      ...groupData,
      ['REPORT TOTAL', report.summary.treatmentCount, report.summary.patientCount, report.summary.production, report.summary.payment,
        report.summary.totalCost, report.summary.netProfit, report.summary.netMargin]
    ];
    const sheet: any = XLSX.utils.aoa_to_sheet(rows);
    sheet['!merges'] = [XLSX.utils.decode_range('A1:H1'), XLSX.utils.decode_range('A2:H2')];
    configureTableSheet(sheet, 4, groupData.length, 'H', [34, 13, 18, 21, 19, 16, 16, 14]);
    setNumberFormat(XLSX, sheet, 5, 5 + groupData.length, [3, 4, 5, 6], currency);
    setNumberFormat(XLSX, sheet, 5, 5 + groupData.length, [7], '0.0%');
    styleReportBanner(XLSX, sheet, 'H');
    styleTable(XLSX, sheet, 4, groupData.length, 5 + groupData.length, 'H', [1, 2, 3, 4, 5, 6, 7], [1, 2]);
    groups.forEach((group, index) => styleProfitCell(sheet, `G${5 + index}`, group.netProfit));
    styleProfitCell(sheet, `G${5 + groupData.length}`, report.summary.netProfit, true);
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  };

  appendGroupSheet('By Treatment', 'TREATMENT PERFORMANCE', 'Treatment Category', report.byTreatment);
  appendGroupSheet('By Clinician', 'CLINICIAN PERFORMANCE', 'Clinician', report.byDoctor);
  appendGroupSheet('By Patient Type', 'PATIENT TYPE PERFORMANCE', 'Patient Type', report.byPatientType);
  return workbook;
};

export const exportMonthlyReportToExcel = async (report: MonthlyReport, metadata: MonthlyReportMetadata) => {
  const XLSX = await import('xlsx-js-style');
  const workbook = await buildMonthlyReportExcelWorkbook(report, metadata);
  XLSX.writeFile(workbook, monthlyReportFilename(metadata, 'xlsx'), { compression: true, cellStyles: true });
};
