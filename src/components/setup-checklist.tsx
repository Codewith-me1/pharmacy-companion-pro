import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Circle, Rocket, X } from "lucide-react";
import { getBusinessSettings } from "@/lib/api/business-settings.functions";
import { getEmailSettings } from "@/lib/api/email-settings.functions";
import { listSuppliers } from "@/lib/api/suppliers.functions";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

type Stats = { stockValue: number; monthlySales: { total: number }[]; monthlyPurchases: { total: number }[] };

/**
 * "Finish setting up" card on the dashboard. Every item is worked out from real data, so it ticks
 * itself off as the pharmacy gets going and disappears when everything is done. Hiding it early
 * is remembered per account in this browser.
 */
export function SetupChecklist({ userId, stats }: { userId: number; stats: Stats }) {
  const storageKey = `medios:setup-checklist-hidden:${userId}`;
  const [hidden, setHidden] = useState(true); // assume hidden until storage is read, avoiding a flash
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(storageKey) === "1");
    } catch {
      setHidden(false);
    }
  }, [storageKey]);

  const { data: business } = useQuery({ queryKey: ["business-settings"], queryFn: () => getBusinessSettings() });
  const { data: email } = useQuery({ queryKey: ["email-settings"], queryFn: () => getEmailSettings() });
  const { data: suppliers } = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers() });

  if (!business || email === undefined || !suppliers) return null;

  const items = [
    {
      done: !!(business.firmName && business.mobile && business.address && business.dlNo),
      title: "Complete pharmacy details",
      hint: "Address and D.L. No print on every bill.",
      to: "/onboarding",
      search: { step: 1 },
    },
    {
      done: !!(email?.enabled && email.hasPassword),
      title: "Connect your email",
      hint: "Pull supplier invoices straight from your inbox.",
      to: "/onboarding",
      search: { step: 3 },
    },
    {
      done: suppliers.length > 0,
      title: "Add a supplier",
      hint: "The distributors you buy from.",
      to: "/app/suppliers",
    },
    {
      done: stats.stockValue > 0 || stats.monthlyPurchases.some((m) => m.total > 0),
      title: "Add stock or a purchase bill",
      hint: "Import your stock list, or scan a supplier invoice.",
      to: "/app/purchases/new",
    },
    {
      done: stats.monthlySales.some((m) => m.total > 0),
      title: "Make your first sale",
      hint: "Search a medicine, add to cart, print.",
      to: "/app/sales",
    },
  ] as const;

  const doneCount = items.filter((i) => i.done).length;
  if (hidden || doneCount === items.length) return null;

  function hide() {
    setHidden(true);
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      /* storage unavailable — hidden for this visit only */
    }
  }

  return (
    <Card className="border-primary/30">
      <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Rocket className="h-4 w-4" />
            </span>
            <div>
              <p className="font-semibold">Finish setting up your pharmacy</p>
              <p className="text-sm text-muted-foreground">
                {doneCount} of {items.length} done
              </p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={hide} aria-label="Hide setup checklist">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <Progress value={(doneCount / items.length) * 100} className="h-1.5" />
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <li key={item.title}>
              <Link
                to={item.to}
                search={"search" in item ? item.search : undefined}
                className="flex items-start gap-2.5 rounded-md border border-border p-3 transition-colors hover:border-primary hover:bg-primary/5"
              >
                {item.done ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                ) : (
                  <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className={item.done ? "text-sm text-muted-foreground line-through" : "text-sm font-medium"}>
                    {item.title}
                  </p>
                  {!item.done && <p className="text-xs text-muted-foreground">{item.hint}</p>}
                </div>
                {!item.done && <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
