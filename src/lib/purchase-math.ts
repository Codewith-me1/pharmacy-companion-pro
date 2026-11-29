// Shared by the purchase entry screen and savePurchase, so the credit-note deduction the user
// sees before saving is exactly the one the server records.

type PurchaseLine = {
  purchasePrice: number;
  quantity: number;
  discount?: number | null;
  gstPercent: number;
  cgst?: number | null;
  sgst?: number | null;
  igst?: number | null;
};

// Rounds to paise, half up. Scaling first through toPrecision strips float noise, so a value that
// is exactly half a paisa on paper (e.g. 2.90625 -> 290.625) rounds up the way billing software
// does instead of down because it was stored as 290.62499999.
export function roundPaise(n: number): number {
  return Math.round(Number((n * 100).toPrecision(12))) / 100;
}

// Bill round off to the whole rupee: 50 paise and above go up (151.50 / 151.58 -> 152), below 50
// go down (151.49 -> 151). Rounds to paise first, so a total that is 151.50 on paper but held as
// 151.4999999 after adding up many lines still goes up instead of silently down.
export function roundToRupee(n: number): number {
  return Math.round(roundPaise(n));
}

/** Whole-rupee total and the round-off that gets there (e.g. 151.58 -> 152, round off +0.42). */
export function billRounding(amount: number) {
  const exact = roundPaise(amount);
  const total = roundToRupee(exact);
  return { exact, total, roundOff: roundPaise(total - exact) };
}

// Every amount below is rounded to paise per line, then summed — the same way supplier billing
// software (e.g. C-Square/Marg) prints its invoice foot. Summing unrounded values and rounding
// once at the end drifts from the printed invoice by a few paise on almost every bill.

// A line's amount as shown in the table: rate x quantity, before any discount. Discount and GST
// are not applied per row — they are totalled once at the foot of the bill (purchaseBillSummary).
export function grossLineAmount(item: { purchasePrice: number; quantity: number }): number {
  return roundPaise(item.purchasePrice * item.quantity);
}

export function lineDiscountAmount(item: {
  purchasePrice: number;
  quantity: number;
  discount?: number | null;
}): number {
  return roundPaise((grossLineAmount(item) * (item.discount ?? 0)) / 100);
}

// Trade discount is applied before GST, matching how suppliers compute it on the printed invoice:
// GST is charged on the discounted (taxable) value, not on rate x quantity.
export function netLineAmount(item: {
  purchasePrice: number;
  quantity: number;
  discount?: number | null;
}): number {
  return roundPaise(grossLineAmount(item) - lineDiscountAmount(item));
}

function isInterState(item: PurchaseLine): boolean {
  return (item.igst ?? 0) > 0 && !(item.cgst ?? 0) && !(item.sgst ?? 0);
}

// GST on one line. Intra-state invoices charge CGST and SGST at half the rate each, and each half
// is rounded on its own (2.906 + 2.906 prints as 2.91 + 2.91 = 5.82, not 5.81). A line read as
// IGST-only (inter-state) is one tax at the full rate, rounded once.
export function lineGstAmount(item: PurchaseLine): number {
  const taxable = netLineAmount(item);
  if (isInterState(item)) return roundPaise((taxable * item.gstPercent) / 100);
  return 2 * roundPaise((taxable * item.gstPercent) / 200);
}

/**
 * How the supplier's software rounded GST — the source of the typical 1-paisa gap:
 *  - "slab": taxable value totalled per GST rate, tax rounded once per rate (the GST summary
 *    table printed on most invoices: "12% — Taxable 1234.50 — CGST 74.07 — SGST 74.07").
 *  - "line": tax rounded on every item, then added up.
 */
export type GstMethod = "slab" | "line";

export type GstSlab = {
  rate: number;
  interState: boolean;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
};

/** GST per rate (and intra/inter-state), computed with the chosen rounding method. */
export function gstSlabs(items: PurchaseLine[], method: GstMethod = "slab"): GstSlab[] {
  const groups = new Map<string, { rate: number; interState: boolean; lines: PurchaseLine[] }>();
  for (const item of items) {
    const interState = isInterState(item);
    const key = `${item.gstPercent}|${interState}`;
    if (!groups.has(key)) groups.set(key, { rate: item.gstPercent, interState, lines: [] });
    groups.get(key)!.lines.push(item);
  }
  return [...groups.values()]
    .map(({ rate, interState, lines }) => {
      const taxable = roundPaise(lines.reduce((sum, item) => sum + netLineAmount(item), 0));
      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      if (method === "slab") {
        if (interState) igst = roundPaise((taxable * rate) / 100);
        else cgst = sgst = roundPaise((taxable * rate) / 200);
      } else {
        for (const item of lines) {
          if (interState) igst += roundPaise((netLineAmount(item) * rate) / 100);
          else cgst += roundPaise((netLineAmount(item) * rate) / 200);
        }
        cgst = roundPaise(cgst);
        sgst = cgst;
        igst = roundPaise(igst);
      }
      return { rate, interState, taxable, cgst, sgst, igst, total: roundPaise(cgst + sgst + igst) };
    })
    .sort((a, b) => a.rate - b.rate || Number(a.interState) - Number(b.interState));
}

// The bill foot: gross of all lines, less all line discounts, GST on the taxable value added, and
// the total rounded to the whole rupee as the payable amount, with the difference as round off.
export function purchaseBillSummary(items: PurchaseLine[], method: GstMethod = "slab") {
  const gross = roundPaise(items.reduce((sum, item) => sum + grossLineAmount(item), 0));
  const discount = roundPaise(items.reduce((sum, item) => sum + lineDiscountAmount(item), 0));
  const taxable = roundPaise(items.reduce((sum, item) => sum + netLineAmount(item), 0));
  const slabs = gstSlabs(items, method);
  const gst = roundPaise(slabs.reduce((sum, slab) => sum + slab.total, 0));
  const total = roundPaise(taxable + gst);
  const netPayable = roundToRupee(total);
  return { gross, discount, taxable, gst, slabs, total, roundOff: roundPaise(netPayable - total), netPayable, method };
}

/**
 * Picks the rounding method that reproduces the supplier's printed figures: their GST amount
 * when known, else their grand total. Null when nothing printed is available to compare, or when
 * both methods give the same answer (then it doesn't matter).
 */
export function detectGstMethod(
  items: PurchaseLine[],
  printed: { taxAmount?: number | null; invoiceTotal?: number | null },
): GstMethod | null {
  if (items.length === 0) return null;
  const slab = purchaseBillSummary(items, "slab");
  const line = purchaseBillSummary(items, "line");
  if (slab.gst === line.gst) return null;
  const pick = (a: number, b: number, target: number) => {
    const da = Math.abs(a - target);
    const db = Math.abs(b - target);
    if (Math.min(da, db) > 0.05 || da === db) return null; // neither is a near-exact match
    return da < db ? ("slab" as const) : ("line" as const);
  };
  if (printed.taxAmount && printed.taxAmount > 0) {
    const byTax = pick(slab.gst, line.gst, printed.taxAmount);
    if (byTax) return byTax;
  }
  if (printed.invoiceTotal && printed.invoiceTotal > 0) {
    // A printed total may be before or after round off — compare against whichever is closer.
    const target = printed.invoiceTotal;
    const s = Math.abs(slab.total - target) <= Math.abs(slab.netPayable - target) ? slab.total : slab.netPayable;
    const l = Math.abs(line.total - target) <= Math.abs(line.netPayable - target) ? line.total : line.netPayable;
    return pick(s, l, target);
  }
  return null;
}

// The bill amount a credit note can be deducted from: the supplier's printed grand total when it
// was entered, otherwise the payable amount calculated from the line items (manual entries often
// leave the invoice total blank).
export function purchaseBillTotal(purchase: {
  invoiceTotal?: number | null;
  items: PurchaseLine[];
  gstMethod?: GstMethod;
}): number {
  if (purchase.invoiceTotal && purchase.invoiceTotal > 0) return purchase.invoiceTotal;
  return purchaseBillSummary(purchase.items, purchase.gstMethod).netPayable;
}

// Applies credit notes in the given order until the bill is covered. A note larger than what is
// left takes only that much, and keeps its remainder for the supplier's next bill.
export function allocateCreditNotes<T extends { id: number; remaining: number }>(
  billTotal: number,
  notes: T[],
): { note: T; amount: number }[] {
  let left = Math.max(0, billTotal);
  const allocations: { note: T; amount: number }[] = [];
  for (const note of notes) {
    if (left <= 0.005) break;
    const amount = Math.round(Math.min(note.remaining, left) * 100) / 100;
    if (amount <= 0) continue;
    allocations.push({ note, amount });
    left -= amount;
  }
  return allocations;
}
