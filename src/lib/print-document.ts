// Prints a standalone HTML document through a hidden iframe instead of a popup window: popups
// get blocked, and printing a popup on a timer can fire before its content has laid out,
// giving a blank page. The iframe is printed only once it has fully loaded.
export function printHtmlDocument(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText =
      "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";

    const cleanup = () => setTimeout(() => frame.remove(), 1000);
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) {
        cleanup();
        reject(new Error("Could not prepare the report for printing."));
        return;
      }
      win.addEventListener("afterprint", cleanup, { once: true });
      // Let the browser finish laying out (fonts, tables) before opening the print dialog.
      setTimeout(() => {
        try {
          win.focus();
          win.print();
          resolve();
        } catch (err) {
          cleanup();
          reject(err instanceof Error ? err : new Error("Printing failed."));
        }
      }, 100);
      // Safety net for browsers that never fire afterprint.
      setTimeout(() => frame.remove(), 60_000);
    };

    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

export function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
}

/** Expiry as printed on strips and invoices: MM/YY. */
export function formatExpiryShort(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getFullYear()).slice(-2)}`;
}

export function todayDdMmYyyy(): string {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

export const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** Shared A4 report styling — black on white, real borders, repeats table headers per page. */
export const REPORT_BASE_CSS = `
  * { box-sizing: border-box; }
  html, body { background: #fff; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 16px; font-size: 12px;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1 { font-size: 16px; text-align: center; margin: 0 0 4px; letter-spacing: 0.5px; }
  h2 { font-size: 13px; margin: 18px 0 6px; }
  .sub { text-align: center; color: #333; margin-bottom: 12px; }
  .meta { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 10px; }
  .meta div { line-height: 1.6; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  th, td { border: 1px solid #333; padding: 4px 6px; vertical-align: top; }
  th { background: #e9e9e9; text-align: left; font-weight: bold; }
  tfoot td { font-weight: bold; background: #f4f4f4; }
  .center { text-align: center; }
  .right { text-align: right; white-space: nowrap; }
  .empty { text-align: center; color: #555; padding: 12px; }
  .signs { display: flex; justify-content: space-between; margin-top: 48px; }
  .signs div { border-top: 1px solid #111; padding-top: 4px; min-width: 180px; text-align: center; }
  @page { size: A4; margin: 12mm; }
  @media print { body { padding: 0; } }
`;
