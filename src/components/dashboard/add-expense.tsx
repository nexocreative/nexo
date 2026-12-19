"use client";

import { aiFetch } from "@/lib/ai-fetch";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Mic, PenLine, Receipt, Check, Upload, Loader2, Square, TrendingUp, FileSpreadsheet, ArrowLeft, Lock, Plus, Repeat, ChevronDown, Users } from "lucide-react";
import { PALETTE, getCategory } from "@/lib/constants";
import { CategoryIcon } from "@/components/dashboard/category-icon";
import { useCategories } from "@/components/dashboard/categories-provider";
import { CategoryFormDialog } from "@/components/dashboard/category-form-dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { Switch } from "@/components/ui/switch";
import { FormSelect } from "@/components/dashboard/form-select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { ImportarSection } from "@/components/dashboard/import-section";
import { createTransaction, createIncome, createRecurring, addGrupoGasto, type BudgetAlert } from "@/app/dashboard/actions";
import { formatEUR, todayLocalISO } from "@/lib/format";
import { cn } from "@/lib/utils";
import { upgradeToast } from "@/lib/upgrade-toast";

/** Muestra un toast por cada umbral de presupuesto recién cruzado al guardar un gasto. */
function notifyBudgetAlerts(alerts?: BudgetAlert[]) {
  for (const a of alerts ?? []) {
    if (a.state === "blocked") {
      toast.error(`Has superado el límite de ${a.label} (${a.pct}%)`);
    } else if (a.state === "alert") {
      toast.warning(`¡Atención! Vas por el ${a.pct}% de ${a.label}`);
    } else {
      toast.warning(`Aviso: ${a.pct}% de ${a.label}`);
    }
  }
}

type ExpenseMethod = "photo" | "voice" | "manual";
type IncomeMethod = "voice" | "manual";

/** Pruebas gratuitas de IA restantes por función; `null` si el usuario es Plus (sin límite de pruebas). */
export type AiTrial = Record<"ticket" | "voice" | "import", number> | null;

/** Sustituye al captor de IA (foto/voz/importar) cuando ya no quedan pruebas gratis, para no hacer perder tiempo al usuario con una petición que sabemos que va a fallar. */
function AiTrialLocked({ label }: { label: string }) {
  return (
    <div className="rounded-3xl border border-dashed border-primary/30 bg-accent/40 p-8 text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
        <Lock className="h-6 w-6" />
      </span>
      <p className="mt-4 text-sm font-semibold text-foreground">Has usado tus pruebas gratis para {label}</p>
      <p className="mt-1 text-xs text-muted-foreground">Hazte Nexo Plus para usarlo sin límite.</p>
      <Link
        href="/dashboard/plus"
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
      >
        Ver Nexo Plus
      </Link>
    </div>
  );
}

const NEW_CATEGORY = "__new__";

/** Grupo de "En conjunto" al que, opcionalmente, también se añade el movimiento. */
export interface JuntoGrupoOption {
  id: string;
  name: string;
  memberIds: string[];
}

/** Día del mes (1-31) a partir de una fecha "YYYY-MM-DD", para usarlo como día por defecto de un movimiento fijo. */
function dayFromISO(iso: string): number {
  const d = Number(iso.slice(8, 10));
  return Math.min(Math.max(d || 1, 1), 31);
}

/** Interruptor "Repetir cada mes" + selector de día, compartido entre gastos e ingresos fijos. */
function FixedToggle({
  checked,
  onCheckedChange,
  day,
  onDayChange,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  day: string;
  onDayChange: (v: string) => void;
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-muted/30 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary">
            <Repeat className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-semibold text-foreground">Repetir cada mes</p>
            <p className="text-xs text-muted-foreground">Se añadirá solo cada mes a partir de ahora</p>
          </div>
        </div>
        <Switch checked={checked} onCheckedChange={onCheckedChange} />
      </div>
      {checked && (
        <div className="mt-3 flex items-center gap-2">
          <label htmlFor="fijo-dia" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Día del mes
          </label>
          <input
            id="fijo-dia"
            type="number"
            min={1}
            max={31}
            value={day}
            onChange={(e) => onDayChange(e.target.value)}
            className="w-20 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
          />
        </div>
      )}
    </div>
  );
}

/** Interruptor "Movimiento en conjunto" + selector de grupo, para añadir el gasto también a un grupo de "En conjunto". */
function JuntoToggle({
  checked,
  onCheckedChange,
  grupoId,
  onGrupoChange,
  grupos,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  grupoId: string;
  onGrupoChange: (v: string) => void;
  grupos: JuntoGrupoOption[];
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-muted/30 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary">
            <Users className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-semibold text-foreground">Movimiento en conjunto</p>
            <p className="text-xs text-muted-foreground">Se añadirá también al grupo que elijas</p>
          </div>
        </div>
        <Switch checked={checked} onCheckedChange={onCheckedChange} />
      </div>
      {checked && (
        <div className="mt-3">
          <FormSelect
            value={grupoId}
            onValueChange={onGrupoChange}
            options={grupos.map((g) => ({ value: g.id, label: g.name }))}
            placeholder="Elige un grupo"
          />
        </div>
      )}
    </div>
  );
}

const expenseMethods: { key: ExpenseMethod; title: string; desc: string; icon: typeof Camera; bg: string; fg: string }[] = [
  { key: "photo", title: "Foto Ticket", desc: "La IA extrae los datos del recibo.", icon: Camera, bg: PALETTE.mintSoft, fg: PALETTE.mintInk },
  { key: "voice", title: "Por Voz", desc: "La IA transcribe y estructura los datos.", icon: Mic, bg: PALETTE.lilaSoft, fg: PALETTE.lilaInk },
  { key: "manual", title: "Manual", desc: "Introduce los detalles paso a paso.", icon: PenLine, bg: PALETTE.peachSoft, fg: PALETTE.peachInk },
];

const incomeMethods: { key: IncomeMethod; title: string; desc: string; icon: typeof Mic; bg: string; fg: string }[] = [
  { key: "voice", title: "Por Voz", desc: "La IA transcribe y estructura los datos.", icon: Mic, bg: PALETTE.lilaSoft, fg: PALETTE.lilaInk },
  { key: "manual", title: "Manual", desc: "Introduce los detalles paso a paso.", icon: PenLine, bg: PALETTE.peachSoft, fg: PALETTE.peachInk },
];

export function AddExpense({
  incomeCategories,
  aiTrial,
  grupos,
  currentUserId,
}: {
  incomeCategories: string[];
  aiTrial: AiTrial;
  grupos: JuntoGrupoOption[];
  currentUserId: string;
}) {
  const [tab, setTab] = React.useState<"gastos" | "ingresos" | "importar">("gastos");

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-3">
        {tab === "importar" ? (
          <button
            onClick={() => setTab("gastos")}
            className="inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted/40"
          >
            <ArrowLeft className="h-4 w-4" /> Volver
          </button>
        ) : (
          <>
            <div className="flex w-fit shrink-0 rounded-xl border border-border/60 bg-muted/40 p-1 gap-1">
              <button
                onClick={() => setTab("gastos")}
                className={cn(
                  "rounded-lg px-3 py-2 text-sm font-semibold transition-colors sm:px-5",
                  tab === "gastos" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Gastos
              </button>
              <button
                onClick={() => setTab("ingresos")}
                className={cn(
                  "rounded-lg px-3 py-2 text-sm font-semibold transition-colors sm:px-5",
                  tab === "ingresos" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Ingresos
              </button>
            </div>
            <button
              onClick={() => setTab("importar")}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border/60 bg-card px-3 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted/40 sm:gap-2 sm:px-4"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span className="sm:hidden">Importar</span>
              <span className="hidden sm:inline">Importar extracto</span>
            </button>
          </>
        )}
      </div>

      {tab === "gastos" ? (
        <GastosSection aiTrial={aiTrial} grupos={grupos} currentUserId={currentUserId} />
      ) : tab === "ingresos" ? (
        <IngresosSection incomeCategories={incomeCategories} aiTrial={aiTrial} />
      ) : (
        <ImportarSection remainingTrial={aiTrial?.import ?? null} />
      )}
    </div>
  );
}

function GastosSection({ aiTrial, grupos, currentUserId }: { aiTrial: AiTrial; grupos: JuntoGrupoOption[]; currentUserId: string }) {
  const router = useRouter();
  const categories = useCategories();
  const [method, setMethod] = React.useState<ExpenseMethod>("manual");
  const [category, setCategory] = React.useState("supermercado");
  const [showNewCategory, setShowNewCategory] = React.useState(false);
  const [merchant, setMerchant] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState(todayLocalISO());
  const [detected, setDetected] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [analyzing, setAnalyzing] = React.useState(false);
  const [fixed, setFixed] = React.useState(false);
  const [fixedDay, setFixedDay] = React.useState(String(dayFromISO(todayLocalISO())));
  const [junto, setJunto] = React.useState(false);
  const [juntoGrupoId, setJuntoGrupoId] = React.useState(grupos[0]?.id ?? "");
  const [receiptPath, setReceiptPath] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<string | null>(null);
  const [recording, setRecording] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const cameraFileRef = React.useRef<HTMLInputElement>(null);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const mountedRef = React.useRef(true);
  const previewUrlRef = React.useRef<string | null>(null);

  // Si el componente se desmonta (p.ej. se cambia de pestaña) a media grabación,
  // libera el micrófono en vez de dejarlo "escuchando" en segundo plano; y evita
  // setState sobre un componente ya desmontado si la IA sigue analizando.
  React.useEffect(() => {
    // Hay que reactivarlo: en desarrollo React monta, desmonta y vuelve a montar.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const mr = mediaRecorderRef.current;
      if (mr && mr.state !== "inactive") {
        mr.stream.getTracks().forEach((t) => t.stop());
      }
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  function pickMethod(m: ExpenseMethod) {
    setMethod(m);
    setDetected(false);
    setReceiptPath(null);
    setPreview(null);
    setRecording(false);
    if (m === "manual") { setMerchant(""); setAmount(""); }
  }

  async function analyzePhoto(file: File) {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setPreview(url);
    setAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await aiFetch("/api/ticket", fd);
      const json = await res.json();
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (json.upgradeRequired) upgradeToast(json.error, router);
        else toast.error(json.error ?? "No se pudo analizar el ticket");
        return;
      }
      const d = json.data;
      if (d.comercio) setMerchant(d.comercio);
      if (d.importe) setAmount(String(d.importe));
      if (d.categoria) setCategory(d.categoria);
      if (d.fecha) setDate(d.fecha);
      setReceiptPath(json.receiptPath ?? null);
      setDetected(true);
      toast.success("Ticket analizado con IA. Revisa los datos");
    } catch {
      if (mountedRef.current) toast.error("Error de conexión al analizar el ticket");
    } finally {
      if (mountedRef.current) setAnalyzing(false);
    }
  }

  async function startRecordingExpense() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        analyzeVoiceExpense(new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" }));
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch { toast.error("No se pudo acceder al micrófono. Revisa los permisos."); }
  }

  function stopRecordingExpense() { mediaRecorderRef.current?.stop(); setRecording(false); }

  async function analyzeVoiceExpense(blob: Blob) {
    setAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append("file", blob, "audio.webm");
      const res = await aiFetch("/api/voice", fd);
      const json = await res.json();
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (json.upgradeRequired) upgradeToast(json.error, router);
        else toast.error(json.error ?? "No se pudo procesar la voz");
        return;
      }
      const d = json.data;
      if (d.comercio) setMerchant(d.comercio);
      if (d.importe) setAmount(String(d.importe));
      if (d.categoria) setCategory(d.categoria);
      if (d.fecha) setDate(d.fecha);
      setDetected(true);
      toast.success(`Entendido: "${json.transcript}"`);
    } catch {
      if (mountedRef.current) toast.error("Error de conexión al procesar la voz");
    } finally {
      if (mountedRef.current) setAnalyzing(false);
    }
  }

  async function confirm() {
    if (!amount || Number(amount) <= 0) { toast.error("Indica un importe válido"); return; }
    if (fixed && !merchant.trim()) { toast.error("Indica un comercio o concepto para hacerlo fijo"); return; }
    if (!fixed && junto && !juntoGrupoId) { toast.error("Elige un grupo"); return; }
    setPending(true);
    try {
      const res = fixed
        ? await createRecurring({
            type: "expense",
            amount: Number(amount),
            category,
            description: merchant.trim(),
            day_of_month: Number(fixedDay),
          })
        : await createTransaction({
            type: "expense",
            amount: Number(amount),
            category,
            merchant: merchant || undefined,
            occurred_at: date,
            source: method,
            receipt_url: receiptPath,
          });
      if (res.ok) {
        if (!fixed && junto && juntoGrupoId) {
          const grupo = grupos.find((g) => g.id === juntoGrupoId);
          const participantIds = grupo && !grupo.memberIds.includes(currentUserId)
            ? [...grupo.memberIds, currentUserId]
            : grupo?.memberIds ?? [currentUserId];
          const grupoRes = await addGrupoGasto({
            grupoId: juntoGrupoId,
            description: merchant.trim() || getCategory(category, categories).label,
            amount: Number(amount),
            occurredAt: date,
            paidBy: currentUserId,
            tipo: "repartido",
            participantIds,
          });
          if (!grupoRes.ok) toast.error(`Gasto guardado, pero no se pudo añadir al grupo: ${grupoRes.error}`);
        }
        toast.success(fixed ? "Gasto fijo añadido" : "Gasto registrado");
        if (!fixed) notifyBudgetAlerts((res as { alerts?: BudgetAlert[] }).alerts);
        router.push("/dashboard/movimientos");
      } else toast.error(res.error);
    } catch {
      toast.error("Error de conexión al guardar el gasto");
    } finally {
      setPending(false);
    }
  }

  const showCapture = method !== "manual" && !detected;

  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-lg font-bold tracking-tight">Método de entrada</h2>
        <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-4">
          {expenseMethods.map((m) => (
            <button
              key={m.key}
              onClick={() => pickMethod(m.key)}
              className={cn(
                "flex flex-col items-center rounded-2xl border bg-card p-3 text-center shadow-sm transition-all hover:-translate-y-0.5 sm:rounded-3xl sm:p-6",
                method === m.key ? "border-primary/50 ring-2 ring-primary/20" : "border-border/60",
              )}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-xl sm:h-14 sm:w-14 sm:rounded-2xl" style={{ backgroundColor: m.bg, color: m.fg }}>
                <m.icon className="h-5 w-5 sm:h-6 sm:w-6" />
              </span>
              <p className="mt-2 text-xs font-bold leading-tight text-primary sm:mt-4 sm:text-base">{m.title}</p>
              <p className="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">{m.desc}</p>
            </button>
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="space-y-5">
          {showCapture && method === "photo" && aiTrial && aiTrial.ticket <= 0 ? (
            <AiTrialLocked label="escanear tickets" />
          ) : showCapture && method === "photo" ? (
            <div className="rounded-3xl border border-dashed border-primary/30 bg-accent/40 p-8 text-center">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) analyzePhoto(f); }}
              />
              <input
                ref={cameraFileRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) analyzePhoto(f); }}
              />
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
                {analyzing ? <Loader2 className="h-6 w-6 animate-spin" /> : <Camera className="h-6 w-6" />}
              </span>
              <p className="mt-4 text-sm font-semibold text-foreground">
                {analyzing ? "Analizando el ticket con IA…" : "Sube o haz una foto del ticket"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">La IA extraerá comercio, importe, fecha y categoría.</p>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    disabled={analyzing}
                    className="mt-5 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                  >
                    <Upload className="h-4 w-4" /> {analyzing ? "Procesando…" : "Añadir foto"}
                    {!analyzing && <ChevronDown className="h-4 w-4 opacity-80" />}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center">
                  <DropdownMenuItem onSelect={() => cameraFileRef.current?.click()} className="cursor-pointer gap-2 py-2.5">
                    <Camera className="h-4 w-4" /> Hacer foto
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => fileRef.current?.click()} className="cursor-pointer gap-2 py-2.5">
                    <Upload className="h-4 w-4" /> Elegir de galería
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : showCapture && method === "voice" && aiTrial && aiTrial.voice <= 0 ? (
            <AiTrialLocked label="registrar por voz" />
          ) : showCapture && method === "voice" ? (
            <div className="rounded-3xl border border-dashed border-primary/30 bg-accent/40 p-8 text-center">
              <span className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
                {recording && <span className="absolute inset-0 animate-ping rounded-2xl" style={{ backgroundColor: PALETTE.lila, opacity: 0.4 }} />}
                {analyzing ? <Loader2 className="h-6 w-6 animate-spin" /> : <Mic className="relative h-6 w-6" />}
              </span>
              <p className="mt-4 text-sm font-semibold text-foreground">
                {analyzing ? "Transcribiendo con IA…" : recording ? "Escuchando… habla ahora" : "Pulsa y di tu gasto en alto"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Ej: &ldquo;Gasolinera, 50 euros, hoy&rdquo;. La IA transcribe y extrae los datos.</p>
              {!recording ? (
                <button
                  onClick={startRecordingExpense}
                  disabled={analyzing}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  <Mic className="h-4 w-4" /> {analyzing ? "Procesando…" : "Empezar a hablar"}
                </button>
              ) : (
                <button
                  onClick={stopRecordingExpense}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#C2496B] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90"
                >
                  <Square className="h-4 w-4" /> Detener y analizar
                </button>
              )}
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="gasto-importe" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Importe</label>
                <div className="mt-1.5 flex items-center rounded-xl border border-border bg-card px-3 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15">
                  <input
                    id="gasto-importe"
                    type="number"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-transparent py-3 text-2xl font-extrabold outline-none"
                  />
                  <span className="text-2xl font-extrabold text-muted-foreground">€</span>
                </div>
              </div>
              <div>
                <label htmlFor="gasto-comercio" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Comercio</label>
                <input
                  id="gasto-comercio"
                  value={merchant}
                  onChange={(e) => setMerchant(e.target.value)}
                  maxLength={120}
                  placeholder="Ej. Mercadona"
                  className="mt-1.5 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
                />
              </div>
              <div>
                <label htmlFor="gasto-fecha" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fecha</label>
                <DatePicker id="gasto-fecha" value={date} onChange={setDate} className="mt-1.5" />
              </div>
              {grupos.length > 0 && (
                <JuntoToggle checked={junto} onCheckedChange={setJunto} grupoId={juntoGrupoId} onGrupoChange={setJuntoGrupoId} grupos={grupos} />
              )}
              <FixedToggle checked={fixed} onCheckedChange={setFixed} day={fixedDay} onDayChange={setFixedDay} />
            </>
          )}

          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Categoría</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {categories.map((c) => (
                <button
                  key={c.key}
                  onClick={() => setCategory(c.key)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
                    category === c.key ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
                  )}
                >
                  <CategoryIcon category={c.key} categories={categories} className="h-3.5 w-3.5" />
                  {c.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowNewCategory(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Plus className="h-3.5 w-3.5" />
                Nueva
              </button>
            </div>
          </div>
        </section>

        <CategoryFormDialog
          open={showNewCategory}
          onOpenChange={setShowNewCategory}
          editing={null}
          onSaved={(key) => key && setCategory(key)}
        />

        <section>
          <h2 className="text-lg font-bold tracking-tight">Previsualización</h2>
          <div className="mt-4 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
            <div className="flex items-start justify-between p-6" style={{ background: `linear-gradient(135deg, ${PALETTE.lilaSoft}, ${PALETTE.mintSoft})` }}>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                  {detected ? "Gasto detectado" : "Resumen del gasto"}
                </p>
                <p className="mt-1 text-3xl font-extrabold text-foreground">{amount ? formatEUR(Number(amount)) : "—"}</p>
              </div>
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="Ticket" className="h-12 w-12 rounded-xl object-cover" />
              ) : (
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-card/70" style={{ color: PALETTE.lilaInk }}>
                  <Receipt className="h-5 w-5" />
                </span>
              )}
            </div>
            <div className="space-y-4 p-6">
              <div className="grid grid-cols-2 gap-4">
                <Field label="Comercio" value={merchant || "—"} />
                <Field
                  label={fixed ? "Se repite" : "Fecha"}
                  value={fixed ? `Día ${fixedDay} de cada mes` : new Date(date).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" })}
                />
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Categoría</p>
                <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-bold text-foreground">
                  <CategoryIcon category={category} categories={categories} className="h-4 w-4 text-muted-foreground" />
                  {getCategory(category, categories).label}
                </p>
              </div>
              <button
                disabled={pending || analyzing || !(Number(amount) > 0)}
                onClick={confirm}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 transition-transform hover:-translate-y-0.5 disabled:opacity-60"
              >
                <Check className="h-4 w-4" /> {fixed ? "Confirmar gasto fijo" : "Confirmar gasto"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function IngresosSection({ incomeCategories, aiTrial }: { incomeCategories: string[]; aiTrial: AiTrial }) {
  const router = useRouter();
  const [method, setMethod] = React.useState<IncomeMethod>("manual");
  const [amount, setAmount] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [date, setDate] = React.useState(todayLocalISO());
  const [category, setCategory] = React.useState(incomeCategories[0] ?? "Salario");
  const [newCategory, setNewCategory] = React.useState("");
  const [detected, setDetected] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [analyzing, setAnalyzing] = React.useState(false);
  const [fixed, setFixed] = React.useState(false);
  const [fixedDay, setFixedDay] = React.useState(String(dayFromISO(todayLocalISO())));
  const [recording, setRecording] = React.useState(false);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const mountedRef = React.useRef(true);

  // Si el componente se desmonta (p.ej. se cambia de pestaña) a media grabación,
  // libera el micrófono en vez de dejarlo "escuchando" en segundo plano; y evita
  // setState sobre un componente ya desmontado si la IA sigue analizando.
  React.useEffect(() => {
    // Hay que reactivarlo: en desarrollo React monta, desmonta y vuelve a montar.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const mr = mediaRecorderRef.current;
      if (mr && mr.state !== "inactive") {
        mr.stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  function pickMethod(m: IncomeMethod) {
    setMethod(m);
    setDetected(false);
    setRecording(false);
    if (m === "manual") { setDescription(""); setAmount(""); }
  }

  async function startRecordingIncome() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        analyzeVoiceIncome(new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" }));
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch { toast.error("No se pudo acceder al micrófono. Revisa los permisos."); }
  }

  function stopRecordingIncome() { mediaRecorderRef.current?.stop(); setRecording(false); }

  async function analyzeVoiceIncome(blob: Blob) {
    setAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append("file", blob, "audio.webm");
      const res = await aiFetch("/api/voice", fd);
      const json = await res.json();
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (json.upgradeRequired) upgradeToast(json.error, router);
        else toast.error(json.error ?? "No se pudo procesar la voz");
        return;
      }
      const d = json.data;
      if (d.comercio) setDescription(d.comercio);
      if (d.importe) setAmount(String(d.importe));
      if (d.fecha) setDate(d.fecha);
      setDetected(true);
      toast.success(`Entendido: "${json.transcript}"`);
    } catch {
      if (mountedRef.current) toast.error("Error de conexión al procesar la voz");
    } finally {
      if (mountedRef.current) setAnalyzing(false);
    }
  }

  const finalCategory = category === NEW_CATEGORY ? newCategory.trim() : category;

  async function confirm() {
    if (!amount || Number(amount) <= 0) { toast.error("Indica un importe válido"); return; }
    if (!finalCategory) { toast.error("Indica una categoría"); return; }
    setPending(true);
    try {
      const res = fixed
        ? await createRecurring({
            type: "income",
            amount: Number(amount),
            category: finalCategory,
            description: description.trim() || finalCategory,
            day_of_month: Number(fixedDay),
          })
        : await createIncome({
            amount: Number(amount),
            category: finalCategory,
            description,
            occurred_at: date,
          });
      if (res.ok) {
        toast.success(fixed ? "Ingreso fijo añadido" : "Ingreso registrado");
        router.push("/dashboard/movimientos");
      } else toast.error(res.error);
    } catch {
      toast.error("Error de conexión al guardar el ingreso");
    } finally {
      setPending(false);
    }
  }

  const showCapture = method !== "manual" && !detected;

  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-lg font-bold tracking-tight">Método de entrada</h2>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-4 max-w-sm">
          {incomeMethods.map((m) => (
            <button
              key={m.key}
              onClick={() => pickMethod(m.key)}
              className={cn(
                "flex flex-col items-center rounded-2xl border bg-card p-3 text-center shadow-sm transition-all hover:-translate-y-0.5 sm:rounded-3xl sm:p-6",
                method === m.key ? "border-primary/50 ring-2 ring-primary/20" : "border-border/60",
              )}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-xl sm:h-14 sm:w-14 sm:rounded-2xl" style={{ backgroundColor: m.bg, color: m.fg }}>
                <m.icon className="h-5 w-5 sm:h-6 sm:w-6" />
              </span>
              <p className="mt-2 text-xs font-bold leading-tight text-primary sm:mt-4 sm:text-base">{m.title}</p>
              <p className="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">{m.desc}</p>
            </button>
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="space-y-5">
          {showCapture && aiTrial && aiTrial.voice <= 0 ? (
            <AiTrialLocked label="registrar por voz" />
          ) : showCapture ? (
            <div className="rounded-3xl border border-dashed border-primary/30 bg-accent/40 p-8 text-center">
              <span className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
                {recording && <span className="absolute inset-0 animate-ping rounded-2xl" style={{ backgroundColor: PALETTE.lila, opacity: 0.4 }} />}
                {analyzing ? <Loader2 className="h-6 w-6 animate-spin" /> : <Mic className="relative h-6 w-6" />}
              </span>
              <p className="mt-4 text-sm font-semibold text-foreground">
                {analyzing ? "Transcribiendo con IA…" : recording ? "Escuchando… habla ahora" : "Pulsa y di tu ingreso en alto"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Ej: &ldquo;Nómina de junio, dos mil euros&rdquo;. La IA transcribe y extrae los datos.</p>
              {!recording ? (
                <button
                  onClick={startRecordingIncome}
                  disabled={analyzing}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  <Mic className="h-4 w-4" /> {analyzing ? "Procesando…" : "Empezar a hablar"}
                </button>
              ) : (
                <button
                  onClick={stopRecordingIncome}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#C2496B] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90"
                >
                  <Square className="h-4 w-4" /> Detener y analizar
                </button>
              )}
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="ingreso-importe" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Importe</label>
                <div className="mt-1.5 flex items-center rounded-xl border border-border bg-card px-3 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15">
                  <input
                    id="ingreso-importe"
                    type="number"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-transparent py-3 text-2xl font-extrabold outline-none"
                  />
                  <span className="text-2xl font-extrabold text-muted-foreground">€</span>
                </div>
              </div>
              <div>
                <label htmlFor="ingreso-descripcion" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Descripción</label>
                <input
                  id="ingreso-descripcion"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={240}
                  placeholder="Ej. Nómina de junio"
                  className="mt-1.5 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
                />
              </div>
              <div>
                <label htmlFor="ingreso-fecha" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fecha</label>
                <DatePicker id="ingreso-fecha" value={date} onChange={setDate} className="mt-1.5" />
              </div>
              <FixedToggle checked={fixed} onCheckedChange={setFixed} day={fixedDay} onDayChange={setFixedDay} />
            </>
          )}

          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Categoría</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {incomeCategories.map((c) => (
                <button
                  key={c}
                  onClick={() => setCategory(c)}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
                    category === c ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
                  )}
                >
                  {c}
                </button>
              ))}
              <button
                onClick={() => setCategory(NEW_CATEGORY)}
                className={cn(
                  "rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
                  category === NEW_CATEGORY ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
                )}
              >
                + Nueva
              </button>
            </div>
            {category === NEW_CATEGORY && (
              <input
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="Nombre de la categoría"
                className="mt-2 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
              />
            )}
          </div>
        </section>

        <section>
          <h2 className="text-lg font-bold tracking-tight">Previsualización</h2>
          <div className="mt-4 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
            <div className="flex items-start justify-between p-6" style={{ background: `linear-gradient(135deg, ${PALETTE.mintSoft}, ${PALETTE.lilaSoft})` }}>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                  {detected ? "Ingreso detectado" : "Resumen del ingreso"}
                </p>
                <p className="mt-1 text-3xl font-extrabold text-foreground">{amount ? `+${formatEUR(Number(amount))}` : "—"}</p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-card/70" style={{ color: PALETTE.mintInk }}>
                <TrendingUp className="h-5 w-5" />
              </span>
            </div>
            <div className="space-y-4 p-6">
              <div className="grid grid-cols-2 gap-4">
                <Field label="Descripción" value={description || "—"} />
                <Field
                  label={fixed ? "Se repite" : "Fecha"}
                  value={fixed ? `Día ${fixedDay} de cada mes` : new Date(date).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" })}
                />
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Categoría</p>
                <p className="mt-1 text-sm font-bold text-foreground">{finalCategory || "—"}</p>
              </div>
              <button
                disabled={pending || analyzing}
                onClick={confirm}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 transition-transform hover:-translate-y-0.5 disabled:opacity-60"
              >
                <Check className="h-4 w-4" /> {fixed ? "Confirmar ingreso fijo" : "Confirmar ingreso"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-sm font-bold text-foreground">{value}</p>
    </div>
  );
}
