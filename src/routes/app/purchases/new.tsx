import { useDeferredValue, useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Camera,
  ChevronDown,
  ImagePlus,
  Loader2,
  Mail,
  Plus,
  ReceiptText,
  ScanLine,
  SearchCheck,
  SquarePen,
  Trash2,
} from "lucide-react";
import { extractInvoice, savePurchase } from "@/lib/api/purchases.functions";
import { listMedicines } from "@/lib/api/medicines.functions";
import { listOpenCreditNotes } from "@/lib/api/credit-notes.functions";
import {
  allocateCreditNotes,
  grossLineAmount,
  purchaseBillSummary,
  detectGstMethod,
  type GstMethod,
  purchaseBillTotal,
} from "@/lib/purchase-math";
import { fileToBase64 } from "@/lib/file-to-base64";
import { MAX_DIRECT_PDF_BYTES, pdfToImageBlob } from "@/lib/pdf-to-image";
import { extractPdfText } from "@/lib/pdf-text";
import { enhanceInvoiceImage } from "@/lib/enhance-image";
import { FetchEmailDialog } from "@/components/fetch-email-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/date-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate, formatInr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

export const Route = createFileRoute("/app/purchases/new")({
  component: NewPurchase,
});

// The server function's client-side inferred return type narrows medicineId to plain `number`,
// even though a brand-new (not-yet-in-the-DB) line item genuinely has none yet — savePurchase's
// actual schema accepts `number | null` here, so widen it back for the client-side draft state.
type DraftItem = Omit<Awaited<ReturnType<typeof extractInvoice>>["draft"]["items"][number], "medicineId"> & {
  medicineId: number | null;
};
type Draft = Omit<Awaited<ReturnType<typeof extractInvoice>>["draft"], "items"> & { items: DraftItem[] };

const FLAG_LABELS: Record<string, string> = {
  wrong_expiry: "Wrong expiry",
  duplicate_batch: "Duplicate batch",
  existing_batch: "Existing batch",
  price_change: "Price changed",
  gst_mismatch: "GST mismatch",
  quantity_mismatch: "Qty issue",
  possible_duplicate_data: "Check vs photo — looks copied",
};

const emptyDraft: Draft = {
  supplier: { id: null, name: "", gstNumber: "", dlNo: "", address: "" },
  invoiceNumber: "",
  serialNumber: "",
  invoiceDate: "",
  billNumber: "",
  invoiceTotal: 0,
  netAmount: 0,
  taxAmount: 0,
  items: [],
  overallConfidence: 1,
};

function NewPurchase() {
  const navigate = useNavigate();
  const [step, setStep] = useState<"capture" | "converting" | "enhancing" | "extracting" | "review">("capture");
  const [showEmailDialog, setShowEmailDialog] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sourceLabel, setSourceLabel] = useState<"camera" | "pdf" | "email" | "manual">("camera");
  const [saving, setSaving] = useState(false);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [medicineSearch, setMedicineSearch] = useState("");
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  const [showAdvancedCols, setShowAdvancedCols] = useState(false);
  const debouncedMedicineSearch = useDebouncedValue(medicineSearch);
  const { data: medicineResults } = useQuery({
    placeholderData: keepPreviousData,
    queryKey: ["medicines", debouncedMedicineSearch],
    queryFn: () => listMedicines({ data: { search: debouncedMedicineSearch } }),
    enabled: addItemOpen,
  });
  // Open credit notes from this bill's supplier are deducted by default; the user can untick any
  // they'd rather keep for a later bill. Tracked as exclusions so newly found notes start ticked.
  const [excludedNoteIds, setExcludedNoteIds] = useState<number[]>([]);
  const supplierName = useDeferredValue(draft?.supplier.name.trim() ?? "");
  const supplierId = draft?.supplier.id ?? null;
  const { data: openCredit } = useQuery({
    queryKey: ["open-credit-notes", supplierId, supplierName],
    queryFn: () => listOpenCreditNotes({ data: { supplierId, supplierName } }),
    enabled: step === "review" && (supplierId != null || supplierName.length > 0),
  });
  const openNotes = openCredit?.notes ?? [];
  const selectedNotes = openNotes.filter((n) => !excludedNoteIds.includes(n.id));
  // GST rounding: per rate slab or per item. Picked automatically when the supplier's printed GST
  // (or grand total) tells us which one their software used; otherwise the user's last choice.
  const [gstMethodChoice, setGstMethodChoice] = useState<GstMethod | null>(null);
  const [preferredGstMethod, setPreferredGstMethod] = useState<GstMethod>("slab");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("medios:gst-method");
      if (saved === "slab" || saved === "line") setPreferredGstMethod(saved);
    } catch {
      /* storage unavailable — keep the default */
    }
  }, []);
  const detectedGstMethod = draft
    ? detectGstMethod(draft.items, { taxAmount: draft.taxAmount, invoiceTotal: draft.invoiceTotal })
    : null;
  const gstMethod: GstMethod = gstMethodChoice ?? detectedGstMethod ?? preferredGstMethod;
  function chooseGstMethod(method: GstMethod) {
    setGstMethodChoice(method);
    setPreferredGstMethod(method);
    try {
      localStorage.setItem("medios:gst-method", method);
    } catch {
      /* not remembered — fine */
    }
  }
  const summary = purchaseBillSummary(draft?.items ?? [], gstMethod);
  const billTotal = draft
    ? purchaseBillTotal({ invoiceTotal: draft.invoiceTotal, items: draft.items, gstMethod })
    : 0;
  const creditAllocations = allocateCreditNotes(billTotal, selectedNotes);
  const creditDeduction = creditAllocations.reduce((sum, a) => sum + a.amount, 0);

  function startManualEntry() {
    setSourceLabel("manual");
    setDraft(emptyDraft);
    setStep("review");
  }

  function pushItem(item: DraftItem) {
    setDraft((d) => {
      const base = d ?? emptyDraft;
      return { ...base, items: [...base.items, item] };
    });
    setAddItemOpen(false);
    setMedicineSearch("");
    if (step !== "review") setStep("review");
  }

  function addManualItem(m: NonNullable<typeof medicineResults>[number]) {
    pushItem({
      medicineId: m.id,
      medicineNameRaw: m.name,
      pack: m.pack,
      batchNo: null,
      expiryDate: null,
      manufactureDate: null,
      hsnCode: m.hsnCode,
      mrp: m.mrp,
      ptr: 0,
      pts: 0,
      purchasePrice: m.purchasePrice,
      sellingPrice: m.sellingPrice,
      gstPercent: m.gstPercent,
      cgst: 0,
      sgst: 0,
      igst: 0,
      discount: 0,
      scheme: null,
      freeQty: 0,
      quantity: 0,
      confidence: 1,
      flags: [],
    });
  }

  // For a genuinely new medicine that isn't in the catalog/database yet — every field starts
  // blank/zero and is filled in directly in the table, same as any other row.
  function addBlankItem(nameHint = "") {
    pushItem({
      medicineId: null,
      medicineNameRaw: nameHint.trim().toUpperCase(),
      pack: null,
      batchNo: null,
      expiryDate: null,
      manufactureDate: null,
      hsnCode: null,
      mrp: 0,
      ptr: 0,
      pts: 0,
      purchasePrice: 0,
      sellingPrice: 0,
      gstPercent: 12,
      cgst: 0,
      sgst: 0,
      igst: 0,
      discount: 0,
      scheme: null,
      freeQty: 0,
      quantity: 0,
      confidence: 1,
      flags: [],
    });
  }

  async function processBase64(base64: string, mimeType: string, source: "camera" | "pdf" | "email") {
    setSourceLabel(source);
    // PDFs go to the OCR untouched (it reads every page); only photos get cleaned up first.
    const isPdf = mimeType === "application/pdf";
    if (!isPdf) setStep("enhancing");
    const enhanced = isPdf ? { base64, mimeType } : await enhanceInvoiceImage(base64, mimeType);
    setStep("extracting");
    try {
      const result = await extractInvoice({
        data: { imageBase64: enhanced.base64, mimeType: enhanced.mimeType, sourceLabel: source },
      });
      setDraft(result.draft);
      setStep("review");
      toast.success(`Extracted ${result.draft.items.length} line item(s) from the invoice.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to extract invoice.");
      setStep("capture");
    }
  }

  async function processFile(file: Blob, source: "camera" | "pdf" | "email") {
    const { base64, mimeType } = await fileToBase64(file);
    await processBase64(base64, mimeType, source);
  }

  async function processRawText(text: string, source: "camera" | "pdf" | "email") {
    setSourceLabel(source);
    setStep("extracting");
    try {
      const result = await extractInvoice({ data: { rawText: text, sourceLabel: source } });
      setDraft(result.draft);
      setStep("review");
      toast.success(
        `Extracted ${result.draft.items.length} line item(s) directly from the PDF's own text — no OCR needed, so this reading is exact.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to extract invoice.");
      setStep("capture");
    }
  }

  async function processMaybePdf(file: File, source: "camera" | "pdf" | "email") {
    if (file.type !== "application/pdf") {
      await processFile(file, source);
      return;
    }
    setStep("converting");
    try {
      // A digitally-generated invoice PDF has its own exact text — read that directly instead of
      // rasterizing to a photo and OCR'ing it back into text, since that round-trip can only ever
      // lose accuracy, never gain it. Only fall back to image+OCR when there's no usable text
      // layer, which means this is a scanned invoice saved as a PDF.
      const { text, hasMeaningfulText } = await extractPdfText(file);
      if (hasMeaningfulText) {
        await processRawText(text, source);
        return;
      }
      // A scanned PDF: send it whole so every page is read, unless it's too big to upload.
      if (file.size <= MAX_DIRECT_PDF_BYTES) {
        await processFile(file, source);
        return;
      }
      const imageBlob = await pdfToImageBlob(file);
      await processFile(imageBlob, source);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to read this PDF. Try exporting it as an image instead.");
      setStep("capture");
    }
  }

  function updateItem(index: number, patch: Partial<DraftItem>) {
    setDraft((d) => {
      if (!d) return d;
      const items = [...d.items];
      items[index] = { ...items[index], ...patch };
      return { ...d, items };
    });
  }

  // Enter moves to the next field (medicine -> pack -> batch -> ...), and from a row's last field
  // to the first field of the next row — keyboard entry without reaching for the mouse or Tab.
  // Enter on the very last field of the bottom row adds a fresh empty row and jumps to its
  // medicine name, so a whole bill can be typed without touching the mouse.
  function handleGridEnter(e: React.KeyboardEvent<HTMLTableElement>) {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    const inputs = Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>("tbody input"));
    const next = inputs[inputs.indexOf(e.target) + 1];
    e.preventDefault();
    if (next) {
      next.focus();
      next.select();
    } else {
      focusNewRowRef.current = true;
      addBlankItem();
    }
  }

  const itemsTableRef = useRef<HTMLTableElement>(null);
  const focusNewRowRef = useRef(false);
  const itemCount = draft?.items.length ?? 0;
  useEffect(() => {
    if (!focusNewRowRef.current) return;
    focusNewRowRef.current = false;
    const rows = itemsTableRef.current?.querySelectorAll("tbody tr");
    rows?.[rows.length - 1]?.querySelector<HTMLInputElement>("input")?.focus();
  }, [itemCount]);

  function removeItem(index: number) {
    setDraft((d) => (d ? { ...d, items: d.items.filter((_, i) => i !== index) } : d));
  }

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    try {
      const result = await savePurchase({
        data: {
          supplier: draft.supplier,
          invoiceNumber: draft.invoiceNumber,
          serialNumber: draft.serialNumber,
          invoiceDate: draft.invoiceDate,
          billNumber: draft.billNumber,
          invoiceTotal: draft.invoiceTotal,
          netAmount: draft.netAmount,
          taxAmount: draft.taxAmount,
          sourceLabel,
          overallConfidence: draft.overallConfidence,
          items: draft.items,
          // Only notes that actually take part of this bill; a ticked note left over once the bill
          // is fully covered stays open for the next one.
          creditNoteIds: creditAllocations.map((a) => a.note.id),
          gstMethod,
        },
      });
      toast.success(
        result.creditNoteAmount > 0
          ? `Purchase #${result.purchaseId} saved — ${formatInr(result.creditNoteAmount)} credit note deducted.`
          : `Purchase #${result.purchaseId} saved.`,
      );
      navigate({ to: "/app/purchases" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save purchase.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-bold">Purchase Entry — AI Powered</h1>
        <p className="text-sm text-muted-foreground">
          Snap a photo of a supplier invoice and let AI fill in the details, or add items manually. Verify before
          saving.
        </p>
      </div>

      {step === "capture" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-6 p-10">
            <ScanLine className="h-12 w-12 text-primary" />
            <p className="text-center text-sm text-muted-foreground">
              Choose how you'd like to capture the invoice
            </p>
            <div className="grid w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm hover:bg-accent">
                <Camera className="h-5 w-5" />
                Mobile Camera
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && processFile(e.target.files[0], "camera")}
                />
              </label>
              <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm hover:bg-accent">
                <ImagePlus className="h-5 w-5" />
                PDF Upload
                <input
                  type="file"
                  accept="image/*,.pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && processMaybePdf(e.target.files[0], "pdf")}
                />
              </label>
              <button
                className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm hover:bg-accent"
                onClick={startManualEntry}
              >
                <SquarePen className="h-5 w-5" />
                Manual Entry
              </button>
              <button
                className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm hover:bg-accent"
                onClick={() => setShowEmailDialog(true)}
              >
                <Mail className="h-5 w-5" />
                Fetch from Email
              </button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "converting" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-4 p-16">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">Reading PDF…</p>
          </CardContent>
        </Card>
      )}

      {step === "enhancing" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-4 p-16">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">Sharpening and correcting the photo…</p>
          </CardContent>
        </Card>
      )}

      {step === "extracting" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-4 p-16">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">AI is reading the invoice…</p>
          </CardContent>
        </Card>
      )}

      {step === "review" && draft && (
        <div className="flex flex-col gap-4">
          {draft.overallConfidence < 0.6 && (
            <Card className="border-amber-500/50 bg-amber-500/10">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  Overall confidence is only {Math.round(draft.overallConfidence * 100)}% — the photo may have been
                  blurry, dark, or at an angle. Carefully check every row below against the original invoice, or
                  retake the photo in better light for a cleaner read.
                </p>
                <Button variant="outline" size="sm" onClick={() => setStep("capture")}>
                  Retake Photo
                </Button>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Invoice Details</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <Field label="Supplier">
                  <Input
                    value={draft.supplier.name}
                    onChange={(e) => setDraft({ ...draft, supplier: { ...draft.supplier, name: e.target.value } })}
                  />
                </Field>
                <Field label="Invoice Number">
                  <Input value={draft.invoiceNumber} onChange={(e) => setDraft({ ...draft, invoiceNumber: e.target.value })} />
                </Field>
                <Field label="Invoice Date">
                  <DateInput
                    value={draft.invoiceDate}
                    onChange={(v) => setDraft({ ...draft, invoiceDate: v })}
                  />
                </Field>
                <Field label="Invoice Total">
                  <Input
                    type="number"
                    placeholder="0"
                    value={draft.invoiceTotal || ""}
                    onChange={(e) => setDraft({ ...draft, invoiceTotal: Number(e.target.value) })}
                  />
                </Field>
              </div>

              <Collapsible open={moreDetailsOpen} onOpenChange={setMoreDetailsOpen}>
                <CollapsibleTrigger className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", moreDetailsOpen && "rotate-180")} />
                  More invoice details (GST, D.L. No, serial/bill number, tax &amp; net amount)
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-4">
                  <Field label="Supplier GST">
                    <Input
                      value={draft.supplier.gstNumber}
                      onChange={(e) => setDraft({ ...draft, supplier: { ...draft.supplier, gstNumber: e.target.value } })}
                    />
                  </Field>
                  <Field label="Supplier D.L. No">
                    <Input
                      value={draft.supplier.dlNo}
                      onChange={(e) => setDraft({ ...draft, supplier: { ...draft.supplier, dlNo: e.target.value } })}
                    />
                  </Field>
                  <Field label="Serial Number">
                    <Input value={draft.serialNumber} onChange={(e) => setDraft({ ...draft, serialNumber: e.target.value })} />
                  </Field>
                  <Field label="Bill Number">
                    <Input value={draft.billNumber} onChange={(e) => setDraft({ ...draft, billNumber: e.target.value })} />
                  </Field>
                  <Field label="Tax Amount">
                    <Input
                      type="number"
                      placeholder="0"
                      value={draft.taxAmount || ""}
                      onChange={(e) => setDraft({ ...draft, taxAmount: Number(e.target.value) })}
                    />
                  </Field>
                  <Field label="Net Amount">
                    <Input
                      type="number"
                      placeholder="0"
                      value={draft.netAmount || ""}
                      onChange={(e) => setDraft({ ...draft, netAmount: Number(e.target.value) })}
                    />
                  </Field>
                </CollapsibleContent>
              </Collapsible>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
              <CardTitle className="text-sm">
                Line Items ({draft.items.length}) · Overall confidence {Math.round(draft.overallConfidence * 100)}%
              </CardTitle>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => setShowAdvancedCols((v) => !v)}>
                  {showAdvancedCols ? "Hide" : "Show"} HSN / Free Qty / GST columns
                </Button>
                <Button size="sm" variant="outline" onClick={() => addBlankItem()}>
                  <SquarePen className="h-4 w-4" /> New Medicine
                </Button>
                <Popover open={addItemOpen} onOpenChange={setAddItemOpen}>
                  <PopoverTrigger asChild>
                    <Button size="sm" variant="outline">
                      <Plus className="h-4 w-4" /> Add Item
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-80 p-0" align="end">
                    <Command shouldFilter={false}>
                      <CommandInput
                        placeholder="Type a medicine name…"
                        value={medicineSearch}
                        onValueChange={setMedicineSearch}
                      />
                      <CommandList>
                        <CommandEmpty>
                          {medicineSearch
                            ? `No medicine matched — use "New Medicine" instead.`
                            : "Start typing to search medicines…"}
                        </CommandEmpty>
                        <CommandGroup>
                          {medicineResults?.map((m) => (
                            <CommandItem key={m.id} value={String(m.id)} onSelect={() => addManualItem(m)}>
                              <div className="flex flex-1 items-center justify-between gap-2">
                                <div className="flex flex-col">
                                  <span className="font-medium">{m.name}</span>
                                  <span className="text-xs text-muted-foreground">
                                    {[m.pack, m.company].filter(Boolean).join(" · ") || "—"}
                                  </span>
                                </div>
                                <SearchCheck className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            </CardHeader>
            <CardContent>
              <Table ref={itemsTableRef} onKeyDown={handleGridEnter}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Medicine</TableHead>
                    <TableHead>Pack</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Expiry</TableHead>
                    {showAdvancedCols && <TableHead>HSN</TableHead>}
                    <TableHead>Qty</TableHead>
                    {showAdvancedCols && <TableHead>Free</TableHead>}
                    <TableHead>Rate ₹</TableHead>
                    <TableHead>MRP ₹</TableHead>
                    <TableHead>Disc %</TableHead>
                    {showAdvancedCols && <TableHead>GST %</TableHead>}
                    <TableHead>Amount ₹</TableHead>
                    <TableHead>Flags</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {draft.items.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={showAdvancedCols ? 14 : 11} className="p-8 text-center text-muted-foreground">
                        No line items yet. Use "Add Item" to search for a medicine and add it manually.
                      </TableCell>
                    </TableRow>
                  )}
                  {draft.items.map((item, i) => (
                    <TableRow
                      key={i}
                      className={cn(item.confidence < 0.7 && "bg-amber-500/5")}
                    >
                      <TableCell className="min-w-40">
                        <Input
                          value={item.medicineNameRaw}
                          onChange={(e) => updateItem(i, { medicineNameRaw: e.target.value.toUpperCase() })}
                        />
                        {item.medicineId && <Badge variant="secondary" className="mt-1">existing medicine</Badge>}
                      </TableCell>
                      <TableCell>
                        <Input
                          className="w-20"
                          value={item.pack ?? ""}
                          onChange={(e) => updateItem(i, { pack: e.target.value.toUpperCase() })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          className="w-24"
                          value={item.batchNo ?? ""}
                          onChange={(e) => updateItem(i, { batchNo: e.target.value.toUpperCase() })}
                        />
                      </TableCell>
                      <TableCell>
                        <DateInput
                          className="w-36"
                          mode="expiry"
                          value={item.expiryDate ?? ""}
                          onChange={(v) => updateItem(i, { expiryDate: v || null })}
                        />
                      </TableCell>
                      {showAdvancedCols && (
                        <TableCell>
                          <Input className="w-20" value={item.hsnCode ?? ""} onChange={(e) => updateItem(i, { hsnCode: e.target.value })} />
                        </TableCell>
                      )}
                      <TableCell>
                        <Input
                          className="w-16"
                          type="number"
                          placeholder="0"
                          value={item.quantity || ""}
                          onChange={(e) => updateItem(i, { quantity: Number(e.target.value) })}
                        />
                      </TableCell>
                      {showAdvancedCols && (
                        <TableCell>
                          <Input
                            className="w-16"
                            type="number"
                            placeholder="0"
                            value={item.freeQty || ""}
                            onChange={(e) => updateItem(i, { freeQty: Number(e.target.value) })}
                          />
                        </TableCell>
                      )}
                      <TableCell>
                        <Input
                          className="w-20"
                          type="number"
                          placeholder="0"
                          value={item.purchasePrice || ""}
                          onChange={(e) => updateItem(i, { purchasePrice: Number(e.target.value) })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          className="w-20"
                          type="number"
                          placeholder="0"
                          value={item.mrp || ""}
                          onChange={(e) => updateItem(i, { mrp: Number(e.target.value) })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          className="w-16"
                          type="number"
                          placeholder="0"
                          value={item.discount ?? ""}
                          onChange={(e) => updateItem(i, { discount: Number(e.target.value) })}
                        />
                      </TableCell>
                      {showAdvancedCols && (
                        <TableCell>
                          <Input
                            className="w-16"
                            type="number"
                            placeholder="0"
                            value={item.gstPercent || ""}
                            onChange={(e) => updateItem(i, { gstPercent: Number(e.target.value) })}
                          />
                        </TableCell>
                      )}
                      <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                        {grossLineAmount(item).toFixed(2)}
                      </TableCell>
                      <TableCell className="max-w-40">
                        <div className="flex flex-wrap gap-1">
                          {(item.flags ?? []).map((flag) => (
                            <Badge key={flag} variant="destructive" className="text-[10px]">
                              {FLAG_LABELS[flag] ?? flag}
                            </Badge>
                          ))}
                          {item.confidence < 0.7 && (
                            <Badge variant="outline" className="border-amber-500 text-[10px] text-amber-600">
                              Low confidence
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" onClick={() => removeItem(i)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {draft.items.length > 0 && (
                <div className="ml-auto mt-4 grid w-full max-w-xs grid-cols-2 gap-1 border-t border-border pt-3 text-sm">
                  <span className="text-muted-foreground">Gross amount</span>
                  <span className="text-right font-mono">{summary.gross.toFixed(2)}</span>
                  <span className="text-muted-foreground">Less: Discount</span>
                  <span className="text-right font-mono">− {summary.discount.toFixed(2)}</span>
                  <span className="text-muted-foreground">Taxable amount</span>
                  <span className="text-right font-mono">{summary.taxable.toFixed(2)}</span>
                  <span className="text-muted-foreground">Add: GST</span>
                  <span className="text-right font-mono">+ {summary.gst.toFixed(2)}</span>
                  {summary.slabs
                    .filter((slab) => slab.total > 0)
                    .map((slab) => (
                      <span
                        key={`${slab.rate}-${slab.interState}`}
                        className="col-span-2 flex justify-between pl-3 text-xs text-muted-foreground"
                      >
                        <span>
                          {slab.rate}% on {slab.taxable.toFixed(2)}
                        </span>
                        <span className="font-mono">
                          {slab.interState
                            ? `IGST ${slab.igst.toFixed(2)}`
                            : `CGST ${slab.cgst.toFixed(2)} + SGST ${slab.sgst.toFixed(2)}`}
                        </span>
                      </span>
                    ))}
                  <span className="col-span-2 flex items-center justify-between gap-2 pl-3 text-xs text-muted-foreground">
                    <span>GST rounded</span>
                    <span className="inline-flex overflow-hidden rounded border border-border">
                      {(["slab", "line"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => chooseGstMethod(m)}
                          className={cn(
                            "px-2 py-0.5",
                            gstMethod === m ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                          )}
                        >
                          {m === "slab" ? "per GST rate" : "per item"}
                        </button>
                      ))}
                    </span>
                  </span>
                  {draft.taxAmount > 0 && (
                    <span
                      className={cn(
                        "col-span-2 pl-3 text-xs",
                        Math.abs(draft.taxAmount - summary.gst) < 0.005 ? "text-primary" : "text-amber-600",
                      )}
                    >
                      {Math.abs(draft.taxAmount - summary.gst) < 0.005
                        ? "✓ Matches the invoice's GST amount"
                        : `Invoice GST is ${draft.taxAmount.toFixed(2)} (difference ${(summary.gst - draft.taxAmount).toFixed(2)})`}
                    </span>
                  )}
                  <span className="text-muted-foreground">Total</span>
                  <span className="text-right font-mono">{summary.total.toFixed(2)}</span>
                  <span className="text-muted-foreground">Round off</span>
                  <span className="text-right font-mono">
                    {summary.roundOff >= 0 ? "+" : "−"} {Math.abs(summary.roundOff).toFixed(2)}
                  </span>
                  <span className="font-semibold">Net payable</span>
                  <span className="text-right font-mono font-semibold">{summary.netPayable.toFixed(2)}</span>
                  {draft.invoiceTotal > 0 && Math.abs(draft.invoiceTotal - summary.netPayable) >= 1 && (
                    <span className="col-span-2 text-xs text-amber-600">
                      Printed invoice total is {draft.invoiceTotal.toFixed(2)} — check rates, discounts
                      and GST against the invoice.
                    </span>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {openNotes.length > 0 && (
            <Card className="border-emerald-500/40">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ReceiptText className="h-4 w-4 text-emerald-600" />
                  Credit notes from {openNotes[0].supplierName} — deducted from this bill
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  {openNotes.map((note) => {
                    const allocation = creditAllocations.find((a) => a.note.id === note.id);
                    const checked = !excludedNoteIds.includes(note.id);
                    return (
                      <label
                        key={note.id}
                        className="flex cursor-pointer items-center gap-3 rounded-md border border-border p-2 text-sm"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) =>
                            setExcludedNoteIds((ids) =>
                              v ? ids.filter((id) => id !== note.id) : [...ids, note.id],
                            )
                          }
                        />
                        <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span className="font-medium">
                            {note.noteNumber ? `CN ${note.noteNumber}` : `Credit note #${note.id}`}
                          </span>
                          {note.noteDate && (
                            <span className="text-xs text-muted-foreground">
                              {formatDate(note.noteDate)}
                            </span>
                          )}
                          <span className="text-xs text-muted-foreground">
                            Available {formatInr(note.remaining)}
                          </span>
                        </div>
                        <span className="font-mono text-sm">
                          {allocation
                            ? `− ${formatInr(allocation.amount)}`
                            : checked
                              ? "not needed"
                              : "kept for later"}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="ml-auto grid w-full max-w-xs grid-cols-2 gap-1 text-sm">
                  <span className="text-muted-foreground">Bill total</span>
                  <span className="text-right font-mono">{formatInr(billTotal)}</span>
                  <span className="text-muted-foreground">Credit note</span>
                  <span className="text-right font-mono text-emerald-600">
                    − {formatInr(creditDeduction)}
                  </span>
                  <span className="font-semibold">Net payable</span>
                  <span className="text-right font-mono font-semibold">
                    {formatInr(billTotal - creditDeduction)}
                  </span>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setStep("capture")}>
              Discard
            </Button>
            <Button onClick={handleSave} disabled={saving || draft.items.length === 0}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Verify &amp; Save
            </Button>
          </div>
        </div>
      )}

      <FetchEmailDialog
        open={showEmailDialog}
        onOpenChange={setShowEmailDialog}
        onSelectImage={(base64, mimeType) => {
          setShowEmailDialog(false);
          processBase64(base64, mimeType, "email");
        }}
        onSelectText={(text) => {
          setShowEmailDialog(false);
          processRawText(text, "email");
        }}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
