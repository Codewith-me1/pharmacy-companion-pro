import {
  REPORT_BASE_CSS,
  escapeHtml as esc,
  formatExpiryShort,
  money,
  printHtmlDocument,
  todayDdMmYyyy,
} from "./print-document";

export type ExpiryReportRow = {
  medicineName: string;
  pack?: string | null;
  batchNo: string;
  supplierName: string | null;
  expiryDate: string;
  daysToExpiry: number;
  quantity: number;
  expiredQuantity: number;
  mrp: number;
  estimatedLoss: number;
  expiredValue: number;
};

export type ExpiryReportData = {
  firmName?: string | null;
  address?: string | null;
  dlNo?: string | null;
  mobile?: string | null;
  /** Window of the "expiring soon" section, in days. */
  horizonDays: number;
  expired: ExpiryReportRow[];
  expiring: ExpiryReportRow[];
  /** The search the user had applied, shown on the report so a filtered print isn't mistaken for the full list. */
  filter?: string;
};

/** Full expiry report: already expired / written-off stock, then stock expiring soon. */
export function printExpiryReport(data: ExpiryReportData): Promise<void> {
  const expiredRows = data.expired
    .map((r, i) => {
      const loss = r.estimatedLoss + r.expiredValue;
      return `<tr>
        <td class="center">${i + 1}</td>
        <td>${esc(r.medicineName)}</td>
        <td class="center">${esc(r.pack || "-")}</td>
        <td class="center">${esc(r.batchNo)}</td>
        <td>${esc(r.supplierName || "-")}</td>
        <td class="center">${esc(formatExpiryShort(r.expiryDate))}</td>
        <td class="right">${r.quantity}</td>
        <td class="right">${r.expiredQuantity}</td>
        <td class="right">${money(r.mrp)}</td>
        <td class="right">${money(loss)}</td>
      </tr>`;
    })
    .join("");
  const expiredTotals = data.expired.reduce(
    (t, r) => ({
      shelf: t.shelf + r.quantity,
      off: t.off + r.expiredQuantity,
      loss: t.loss + r.estimatedLoss + r.expiredValue,
    }),
    { shelf: 0, off: 0, loss: 0 },
  );

  const expiringRows = data.expiring
    .map(
      (r, i) => `<tr>
        <td class="center">${i + 1}</td>
        <td>${esc(r.medicineName)}</td>
        <td class="center">${esc(r.pack || "-")}</td>
        <td class="center">${esc(r.batchNo)}</td>
        <td>${esc(r.supplierName || "-")}</td>
        <td class="center">${esc(formatExpiryShort(r.expiryDate))}</td>
        <td class="right">${r.daysToExpiry}</td>
        <td class="right">${r.quantity}</td>
        <td class="right">${money(r.mrp)}</td>
        <td class="right">${money(r.estimatedLoss)}</td>
      </tr>`,
    )
    .join("");
  const expiringTotals = data.expiring.reduce(
    (t, r) => ({ qty: t.qty + r.quantity, value: t.value + r.estimatedLoss }),
    { qty: 0, value: 0 },
  );

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Expiry Report - ${todayDdMmYyyy()}</title>
<style>${REPORT_BASE_CSS}</style>
</head>
<body>
  <h1>${esc(data.firmName || "EXPIRY REPORT")}</h1>
  ${data.address ? `<div class="sub">${esc(data.address)}</div>` : ""}
  <div class="meta">
    <div>
      <b>EXPIRY REPORT</b><br />
      ${data.dlNo ? `<b>D.L. No:</b> ${esc(data.dlNo)}<br />` : ""}
      ${data.mobile ? `<b>Mobile:</b> ${esc(data.mobile)}` : ""}
    </div>
    <div style="text-align:right">
      <b>Date:</b> ${todayDdMmYyyy()}<br />
      ${data.filter ? `<b>Filtered by:</b> "${esc(data.filter)}"` : ""}
    </div>
  </div>

  <h2>A. Expired / Written-off Stock (${data.expired.length})</h2>
  <table>
    <thead><tr>
      <th class="center">#</th><th>Medicine</th><th class="center">Pack</th><th class="center">Batch</th><th>Supplier</th>
      <th class="center">Expiry</th><th class="right">On Shelf</th><th class="right">Written Off</th><th class="right">MRP</th><th class="right">Loss (Cost)</th>
    </tr></thead>
    <tbody>${expiredRows || `<tr><td colspan="10" class="empty">No expired stock.</td></tr>`}</tbody>
    <tfoot><tr>
      <td colspan="6" class="right">TOTAL</td>
      <td class="right">${expiredTotals.shelf}</td><td class="right">${expiredTotals.off}</td><td></td>
      <td class="right">${money(expiredTotals.loss)}</td>
    </tr></tfoot>
  </table>

  <h2>B. Expiring in the Next ${data.horizonDays} Days (${data.expiring.length})</h2>
  <table>
    <thead><tr>
      <th class="center">#</th><th>Medicine</th><th class="center">Pack</th><th class="center">Batch</th><th>Supplier</th>
      <th class="center">Expiry</th><th class="right">Days Left</th><th class="right">Qty</th><th class="right">MRP</th><th class="right">At Risk (Cost)</th>
    </tr></thead>
    <tbody>${expiringRows || `<tr><td colspan="10" class="empty">Nothing expiring in this window.</td></tr>`}</tbody>
    <tfoot><tr>
      <td colspan="7" class="right">TOTAL</td>
      <td class="right">${expiringTotals.qty}</td><td></td>
      <td class="right">${money(expiringTotals.value)}</td>
    </tr></tfoot>
  </table>
</body>
</html>`;

  return printHtmlDocument(html);
}
