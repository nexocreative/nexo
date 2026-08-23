"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, X } from "lucide-react";
import { PALETTE } from "@/lib/constants";

export function PlusUpsellBanner({ storageKey, text }: { storageKey: string; text: string }) {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    setDismissed(sessionStorage.getItem(storageKey) === "1");
  }, [storageKey]);

  if (dismissed) return null;

  return (
    <div className="flex items-center gap-2 rounded-2xl border border-primary/30 bg-accent/40 px-4 py-3 text-sm font-semibold text-foreground">
      <Sparkles className="h-4 w-4 shrink-0" style={{ color: PALETTE.lilaInk }} />
      <Link href="/dashboard/plus" className="flex-1 transition-colors hover:text-primary">
        {text}
      </Link>
      <button
        type="button"
        aria-label="Cerrar aviso"
        onClick={() => {
          sessionStorage.setItem(storageKey, "1");
          setDismissed(true);
        }}
        className="shrink-0 rounded-lg p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
