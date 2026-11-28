import {
  REPORT_BASE_CSS,
  escapeHtml as esc,
  formatExpiryShort,
  money,
  printHtmlDocument,
  todayDdMmYyyy,
} from "./print-document";

export type SupplierReturnItem = {
  medicineName: string;
  pack?: string | null;
  quantity: number;
  batchNo: string;
  expiryDate: string;
  mrp: number;
};

export type SupplierReturnReportData = {
  firmName?: string | null;
  dlNo?: string | null;
  mobile?: string | null;
  supplierName: string;
  items: SupplierReturnItem[];
};

/** The expiry / breakage return sheet handed to a supplier along with the goods. */
export function printSupplierReturnReport(data: SupplierReturnReportData): Promise<void> {
  const items = data.items.filter((item) => item.quantity > 0);
  let totalQty = 0;
  let totalAmount = 0;
  const rows = items
    .map((item, i) => {
      const amount = item.mrp * item.quantity;
      totalQty += item.quantity;
      totalAmount += amount;
      return `
      <tr>
        <td class="center">${i + 1}</td>
        <td>${esc(item.medicineName)}</td>
        <td class="center">${esc(item.pack || "-")}</td>
        <td class="right">${item.quantity}</td>
        <td class="center">${esc(item.batchNo)}</td>
        <td class="center">${esc(formatExpiryShort(item.expiryDate))}</td>
        <td class="right">${money(item.mrp)}</td>
        <td class="right">${money(amount)}</td>
        <td class="center">EXPIRY</td>
      </tr>`;
    })
    .join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Expiry Return - ${esc(data.supplierName)}</title>
<style>${REPORT_BASE_CSS}</style>
</head>
<body>
  <h1>DETAILS OF EXPIRY / LEAKAGE / BREAKAGE</h1>
  <div class="meta" style="margin-top:12px">
    <div>
      <b>From:</b> ${esc(data.firmName || "")}<br />
      <b>D.L. No:</b> ${esc(data.dlNo || "")}<br />
      <b>Mobile No:</b> ${esc(data.mobile || "")}
    </div>
    <div style="text-align:right">
      <b>Date:</b> ${todayDdMmYyyy()}<br />
      <b>To:</b> ${esc(data.supplierName)}
    </div>
  </div>
  <p>Kindly receive the following goods and issue a credit note for the same:</p>
  <table>
    <thead>
      <tr>
        <th class="center">#</th>
        <th>NAME OF PRODUCT</th>
        <th class="center">PACK</th>
        <th class="right">QTY</th>
        <th class="center">BATCH</th>
        <th class="center">EXPIRY</th>
        <th class="right">MRP</th>
        <th class="right">AMOUNT</th>
        <th class="center">REMARK</th>
      </tr>
    </thead>
    <tbody>${rows || `<tr><td colspan="9" class="empty">No items to return.</td></tr>`}</tbody>
    <tfoot>
      <tr>
        <td colspan="3" class="right">TOTAL (${items.length} item${items.length === 1 ? "" : "s"})</td>
        <td class="right">${totalQty}</td>
        <td colspan="3"></td>
        <td class="right">${money(totalAmount)}</td>
        <td></td>
      </tr>
    </tfoot>
  </table>
  <div class="signs">
    <div>Sent by (${esc(data.firmName || "Pharmacy")})</div>
    <div>Received by (${esc(data.supplierName)})</div>
  </div>
</body>
</html>`;

  return printHtmlDocument(html);
}
