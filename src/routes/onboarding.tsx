import { useEffect, useState } from "react";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Mail,
  PackagePlus,
  Pill,
  Printer,
  Receipt,
  ShoppingCart,
  Store,
  Truck,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { getCurrentUser } from "@/lib/api/auth.functions";
import { getBusinessSettings, saveBusinessSettings } from "@/lib/api/business-settings.functions";
import { getBillSettings, saveBillSettings } from "@/lib/api/bill-settings.functions";
import { getEmailSettings, saveEmailSettings, testEmailConnection } from "@/lib/api/email-settings.functions";
import { printBill } from "@/lib/print-bill";
import { detectMailProvider } from "@/lib/imap-providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

const STEPS = [
  { title: "Pharmacy details", icon: Store },
  { title: "Your bills", icon: Receipt },
  { title: "Email invoices", icon: Mail },
  { title: "Get started", icon: CheckCircle2 },
] as const;

export const Route = createFileRoute("/onboarding")({
  // ?step=2 keeps the user on the same step across a refresh.
  validateSearch: (search: Record<string, unknown>) => {
    const step = Number(search.step);
    return { step: Number.isInteger(step) && step >= 1 && step <= STEPS.length ? step : 1 };
  },
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData({
      queryKey: ["current-user"],
      queryFn: () => getCurrentUser(),
      staleTime: Infinity,
    });
    if (!user) throw redirect({ to: "/login" });
    return { user };
  },
  component: OnboardingPage,
});

function OnboardingPage() {
  const { step } = Route.useSearch();
  const { user } = Route.useRouteContext();
  const navigate = useNavigate({ from: "/onboarding" });
  const goTo = (next: number) => navigate({ search: { step: next } });

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-8">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 font-semibold">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Pill className="h-4 w-4" />
            </span>
            MediOS
          </span>
          <Link to="/app/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            Skip setup for now
          </Link>
        </div>

        <div>
          <h1 className="text-2xl font-bold">Welcome{user.name ? `, ${user.name.split(" ")[0]}` : ""}! Let's set up your pharmacy</h1>
          <p className="text-sm text-muted-foreground">
            A few quick steps — about 3 minutes. You can change everything later in Settings.
          </p>
        </div>

        <Stepper current={step} onSelect={goTo} />

        <Card>
          <CardContent className="p-5 sm:p-6">
            {step === 1 && <PharmacyStep onNext={() => goTo(2)} />}
            {step === 2 && <BillStep onBack={() => goTo(1)} onNext={() => goTo(3)} />}
            {step === 3 && <EmailStep defaultEmail={user.email} onBack={() => goTo(2)} onNext={() => goTo(4)} />}
            {step === 4 && <DoneStep onBack={() => goTo(3)} />}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Stepper({ current, onSelect }: { current: number; onSelect: (step: number) => void }) {
  return (
    <ol className="grid grid-cols-4 gap-2">
      {STEPS.map((s, i) => {
        const n = i + 1;
        const done = n < current;
        const active = n === current;
        return (
          <li key={s.title}>
            <button
              type="button"
              onClick={() => onSelect(n)}
              className="flex w-full flex-col items-center gap-1.5 text-center"
              aria-current={active ? "step" : undefined}
            >
              <span
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-semibold transition-colors",
                  done && "border-primary bg-primary text-primary-foreground",
                  active && "border-primary text-primary",
                  !done && !active && "border-border text-muted-foreground",
                )}
              >
                {done ? <Check className="h-4 w-4" /> : <s.icon className="h-4 w-4" />}
              </span>
              <span className={cn("text-xs", active ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {s.title}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function StepHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function Nav({
  onBack,
  next,
}: {
  onBack?: () => void;
  next: React.ReactNode;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      {onBack ? (
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap gap-2">{next}</div>
    </div>
  );
}

// --- Step 1: pharmacy details ---------------------------------------------------------------

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function PharmacyStep({ onNext }: { onNext: () => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["business-settings"], queryFn: () => getBusinessSettings() });
  const [form, setForm] = useState({ firmName: "", mobile: "", address: "", dlNo: "", gstNumber: "" });
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (data) {
      setForm({
        firmName: data.firmName ?? "",
        mobile: data.mobile ?? "",
        address: data.address ?? "",
        dlNo: data.dlNo ?? "",
        gstNumber: data.gstNumber ?? "",
      });
    }
  }, [data]);

  const digits = form.mobile.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  const errors = {
    firmName: !form.firmName.trim() ? "Pharmacy name is required." : null,
    mobile: digits.length !== 10 ? "Enter a 10-digit mobile number." : null,
    gstNumber:
      form.gstNumber.trim() && !GSTIN_PATTERN.test(form.gstNumber.trim().toUpperCase())
        ? "GSTIN should be 15 characters, like 27ABCDE1234F1Z5."
        : null,
  };
  const valid = !errors.firmName && !errors.mobile && !errors.gstNumber;

  const save = useMutation({
    mutationFn: () =>
      saveBusinessSettings({
        data: {
          firmName: form.firmName.trim(),
          mobile: digits,
          address: form.address.trim(),
          dlNo: form.dlNo.trim().toUpperCase(),
          gstNumber: form.gstNumber.trim().toUpperCase(),
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["business-settings"] });
      onNext();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save pharmacy details."),
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (valid) save.mutate();
      }}
    >
      <StepHeader
        title="Pharmacy details"
        description="These print at the top of every bill and on supplier return reports."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Pharmacy name *" error={touched ? errors.firmName : null}>
            <Input
              value={form.firmName}
              onChange={(e) => setForm({ ...form, firmName: e.target.value })}
              placeholder="e.g. Sai Medical & General Stores"
              autoFocus
            />
          </Field>
        </div>
        <Field label="Mobile number *" error={touched ? errors.mobile : null} hint="Printed on bills for customers to call.">
          <Input
            type="tel"
            inputMode="numeric"
            value={form.mobile}
            onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            placeholder="98765 43210"
          />
        </Field>
        <Field label="Drug License (D.L.) No" hint="As printed on your drug license. Needed on bills by law.">
          <Input
            value={form.dlNo}
            onChange={(e) => setForm({ ...form, dlNo: e.target.value })}
            placeholder="e.g. MH-PZ1-123456, 20B/21B"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Shop address" hint="Street, area, city and PIN code.">
            <Textarea
              rows={2}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="Shop no. 4, Main Road, Andheri East, Mumbai 400069"
            />
          </Field>
        </div>
        <Field
          label="GSTIN (if registered)"
          error={touched ? errors.gstNumber : null}
          hint="Leave blank if you're not GST-registered."
        >
          <Input
            value={form.gstNumber}
            onChange={(e) => setForm({ ...form, gstNumber: e.target.value.toUpperCase() })}
            placeholder="27ABCDE1234F1Z5"
            maxLength={15}
          />
        </Field>
      </div>
      <Nav
        next={
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save & continue"} <ArrowRight className="h-4 w-4" />
          </Button>
        }
      />
    </form>
  );
}

// --- Step 2: bill footer ----------------------------------------------------------------------

function BillStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const queryClient = useQueryClient();
  const { data: bill, isLoading } = useQuery({ queryKey: ["bill-settings"], queryFn: () => getBillSettings() });
  const { data: business } = useQuery({ queryKey: ["business-settings"], queryFn: () => getBusinessSettings() });
  const [footerNote, setFooterNote] = useState("");
  const [termsText, setTermsText] = useState("");

  useEffect(() => {
    if (bill) {
      setFooterNote(bill.footerNote || "Thank you! Get well soon.");
      setTermsText(bill.termsText);
    }
  }, [bill]);

  const save = useMutation({
    mutationFn: () => saveBillSettings({ data: { ...bill!, footerNote, termsText } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bill-settings"] });
      onNext();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save bill settings."),
  });

  function printSample() {
    if (!bill) return;
    try {
      printBill({
        billNumber: "SAMPLE-0001",
        billType: "retail",
        createdAt: new Date().toLocaleDateString("en-IN"),
        firmName: business?.firmName || "Your Pharmacy",
        dlNo: business?.dlNo,
        gstNumber: business?.gstNumber,
        phone: business?.mobile,
        address: business?.address,
        customerName: "Sample Customer",
        doctorName: "Sharma",
        items: [
          { medicineName: "Paracetamol 650", pack: "15s", batchNo: "A2312", expiryDate: "2027-01-01", quantity: 2, rate: 34, mrp: 36 },
          { medicineName: "Azithromycin 500", pack: "3s", batchNo: "AZ1187", expiryDate: "2026-12-01", quantity: 1, rate: 112, mrp: 120 },
        ],
        discount: 0,
        settings: { ...bill, footerNote, termsText },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open the print preview.");
    }
  }

  if (isLoading || !bill) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div>
      <StepHeader
        title="Your bills"
        description="Add a thank-you line and your shop's terms. Columns, layout and extra fields can be changed later in Settings → Bill Customization."
      />
      <div className="flex flex-col gap-4">
        <Field label="Thank-you line (bottom of the bill)">
          <Input value={footerNote} onChange={(e) => setFooterNote(e.target.value)} placeholder="Thank you! Get well soon." />
        </Field>
        <Field label="Terms & conditions" hint="One per line.">
          <Textarea rows={4} value={termsText} onChange={(e) => setTermsText(e.target.value)} />
        </Field>
        <div>
          <Button type="button" variant="outline" onClick={printSample}>
            <Printer className="h-4 w-4" /> Print a sample bill
          </Button>
        </div>
      </div>
      <Nav
        onBack={onBack}
        next={
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save & continue"} <ArrowRight className="h-4 w-4" />
          </Button>
        }
      />
    </div>
  );
}

// --- Step 3: email connection -----------------------------------------------------------------

function EmailStep({ defaultEmail, onBack, onNext }: { defaultEmail: string; onBack: () => void; onNext: () => void }) {
  const queryClient = useQueryClient();
  const { data: saved, isLoading } = useQuery({ queryKey: ["email-settings"], queryFn: () => getEmailSettings() });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState(993);
  const [useTls, setUseTls] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; error?: string } | null>(null);

  useEffect(() => {
    if (isLoading) return;
    const initial = saved?.email || defaultEmail;
    setEmail(initial);
    const provider = detectMailProvider(initial);
    setHost(saved?.imapHost || provider?.host || "");
    setPort(saved?.imapPort || provider?.port || 993);
    setUseTls(saved?.useTls ?? true);
  }, [isLoading, saved, defaultEmail]);

  const provider = detectMailProvider(email);
  const hasSavedPassword = !!saved?.hasPassword && saved.email === email;

  function changeEmail(value: string) {
    setEmail(value);
    setTest(null);
    const p = detectMailProvider(value);
    if (p && p.id !== "other") {
      setHost(p.host);
      setPort(p.port);
      setUseTls(true);
    } else if (p?.id === "other") {
      setAdvancedOpen(true);
    }
  }

  const config = () => ({ email: email.trim(), imapHost: host.trim(), imapPort: port || 993, useTls, password });

  const testMutation = useMutation({
    mutationFn: () => testEmailConnection({ data: config() }),
    onSuccess: (result) => setTest(result),
    onError: (err) => setTest({ ok: false, error: err instanceof Error ? err.message : "Connection failed." }),
  });

  const saveMutation = useMutation({
    mutationFn: () => saveEmailSettings({ data: { ...config(), enabled: true } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["email-settings"] });
      toast.success("Email connected — supplier invoices can now be fetched in Purchase Entry.");
      onNext();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save email settings."),
  });

  const canTest = !!email.trim() && !!host.trim() && (!!password || hasSavedPassword);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div>
      <StepHeader
        title="Connect the email where suppliers send invoices (optional)"
        description="MediOS can then pull invoice PDFs and photos straight from your inbox into Purchase Entry — no downloading or re-typing. You can skip this and connect later in Settings."
      />

      <div className="flex flex-col gap-4">
        <Field label="Email address suppliers send invoices to">
          <Input type="email" value={email} onChange={(e) => changeEmail(e.target.value)} placeholder="yourshop@gmail.com" />
        </Field>

        {provider && (
          <div className="rounded-lg border border-border bg-muted/40 p-4">
            <p className="mb-3 text-sm font-semibold">
              How to get the password for {provider.label}
              {provider.id !== "other" && (
                <span className="font-normal text-muted-foreground"> — your normal login password won't work</span>
              )}
            </p>
            <ol className="flex flex-col gap-3">
              {provider.steps.map((s, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                    {i + 1}
                  </span>
                  <div className="flex flex-col gap-1">
                    <span>{s.text}</span>
                    {s.link && (
                      <a
                        href={s.link.href}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex w-fit items-center gap-1 font-medium text-primary hover:underline"
                      >
                        {s.link.label} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            {provider.warning && (
              <p className="mt-3 flex gap-2 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="h-4 w-4 shrink-0" /> {provider.warning}
              </p>
            )}
          </div>
        )}

        <Field
          label={provider?.id === "gmail" ? "App password (16 letters)" : "App password"}
          hint={hasSavedPassword ? "A password is already saved — leave blank to keep it." : "Paste it exactly as shown; spaces are fine."}
        >
          <Input
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setTest(null);
            }}
            placeholder={hasSavedPassword ? "•••••••• (saved)" : "abcd efgh ijkl mnop"}
            autoComplete="off"
          />
        </Field>

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", advancedOpen && "rotate-180")} />
            Advanced (mail server settings)
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="IMAP server">
              <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.yourdomain.com" />
            </Field>
            <Field label="Port">
              <Input type="number" value={port || ""} onChange={(e) => setPort(Number(e.target.value))} placeholder="993" />
            </Field>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" checked={useTls} onChange={(e) => setUseTls(e.target.checked)} /> Use SSL/TLS
            </label>
          </CollapsibleContent>
        </Collapsible>

        {test && (
          <div
            className={cn(
              "flex gap-2 rounded-md border p-3 text-sm",
              test.ok ? "border-primary/40 bg-primary/5 text-primary" : "border-destructive/40 bg-destructive/5 text-destructive",
            )}
          >
            {test.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
            <span>{test.ok ? "Connected! Your inbox can be read. Save to finish." : test.error}</span>
          </div>
        )}
      </div>

      <Nav
        onBack={onBack}
        next={
          <>
            <Button variant="ghost" onClick={onNext}>
              Skip for now
            </Button>
            <Button variant="outline" onClick={() => testMutation.mutate()} disabled={!canTest || testMutation.isPending}>
              {testMutation.isPending ? "Testing…" : "Test connection"}
            </Button>
            <Button onClick={() => saveMutation.mutate()} disabled={!test?.ok || saveMutation.isPending}>
              {saveMutation.isPending ? "Saving…" : "Save & continue"} <ArrowRight className="h-4 w-4" />
            </Button>
          </>
        }
      />
    </div>
  );
}

// --- Step 4: next steps -----------------------------------------------------------------------

const NEXT_STEPS = [
  {
    to: "/app/suppliers",
    icon: Truck,
    title: "Add your suppliers",
    description: "Distributors you buy from — with GSTIN and D.L. No for purchase records and expiry returns.",
  },
  {
    to: "/app/inventory",
    icon: PackagePlus,
    title: "Add your current stock",
    description: "Add medicines one by one, or import your existing stock list from Excel/CSV.",
  },
  {
    to: "/app/purchases/new",
    icon: Receipt,
    title: "Enter your first purchase bill",
    description: "Snap a photo or upload the PDF — medicines, batches and rates are read automatically.",
  },
  {
    to: "/app/sales",
    icon: ShoppingCart,
    title: "Make your first sale",
    description: "Search a medicine, add to cart and print the bill.",
  },
] as const;

function DoneStep({ onBack }: { onBack: () => void }) {
  return (
    <div>
      <div className="mb-5 flex flex-col items-center gap-2 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <CheckCircle2 className="h-6 w-6" />
        </span>
        <h2 className="text-lg font-semibold">You're all set!</h2>
        <p className="max-w-md text-sm text-muted-foreground">
          Here's what most pharmacies do next. Your dashboard keeps this checklist until it's done.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {NEXT_STEPS.map((s) => (
          <Link
            key={s.to}
            to={s.to}
            className="flex gap-3 rounded-lg border border-border p-4 transition-colors hover:border-primary hover:bg-primary/5"
          >
            <s.icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>
              <p className="text-sm font-semibold">{s.title}</p>
              <p className="text-xs text-muted-foreground">{s.description}</p>
            </div>
          </Link>
        ))}
      </div>
      <Nav
        onBack={onBack}
        next={
          <Button asChild>
            <Link to="/app/dashboard">
              Go to dashboard <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        }
      />
    </div>
  );
}
