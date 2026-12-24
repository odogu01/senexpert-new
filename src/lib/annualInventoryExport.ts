/** Excel SpreadsheetML keeps identifiers as text and avoids formula interpretation. */
const escapeXml = (value: unknown) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function annualWorkbook(rows: unknown[][]) {
  const body = rows.map(row => `<Row>${row.map(value => `<Cell><Data ss:Type="${typeof value === 'number' && Number.isFinite(value) ? 'Number' : 'String'}">${escapeXml(value)}</Data></Cell>`).join('')}</Row>`).join('');
  return `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Annual Inventory"><Table>${body}</Table></Worksheet></Workbook>`;
}

export function downloadAnnualWorkbook(rows: unknown[][], name: string) {
  const url = URL.createObjectURL(new Blob([annualWorkbook(rows)], { type: 'application/vnd.ms-excel' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.xls`;
  link.click();
  URL.revokeObjectURL(url);
}
