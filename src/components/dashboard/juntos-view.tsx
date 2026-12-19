"use client";

import { aiFetch } from "@/lib/ai-fetch";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Users,
  Plus,
  ChevronLeft,
  UserPlus,
  Trash2,
  Check,
  X,
  LogOut,
  CreditCard,
  MoreHorizontal,
  Pencil,
  Palmtree,
  Handshake,
  Camera,
  Mic,
  PenLine,
  Loader2,
  Square,
  Upload,
  Lock,
  Info,
  Wallet,
  ChevronDown,
  Banknote,
  PiggyBank,
} from "lucide-react";
import { subMonths, startOfMonth } from "date-fns";
import {
  createGrupo,
  deleteGrupo,
  leaveGrupo,
  renameGrupo,
  updateGrupoFondoComun,
  inviteGrupoMember,
  respondToGrupoInvite,
  addGrupoGasto,
  updateGrupoGasto,
  deleteGrupoGasto,
  addGrupoAportacion,
  deleteGrupoAportacion,
  settleWithMember,
  createTransaction,
} from "@/app/dashboard/actions";
import { formatEUR, monthKey, monthShort } from "@/lib/format";
import { DatePicker } from "@/components/ui/date-picker";
import { MonthYearPicker } from "@/components/dashboard/month-year-picker";
import { IncomeExpenseBars } from "@/components/charts/income-expense-bars";
import { upgradeToast } from "@/lib/upgrade-toast";
import { PALETTE } from "@/lib/constants";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import type { AiTrial } from "@/components/dashboard/add-expense";
import { FormSelect } from "@/components/dashboard/form-select";
import type { GruposData, GrupoConDetalle } from "@/types/database";

type GastoMethod = "manual" | "voice" | "photo";

const gastoMethods: { key: GastoMethod; title: string; icon: typeof Camera; bg: string; fg: string }[] = [
  { key: "manual", title: "Manual", icon: PenLine, bg: PALETTE.peachSoft, fg: PALETTE.peachInk },
  { key: "voice", title: "Por voz", icon: Mic, bg: PALETTE.lilaSoft, fg: PALETTE.lilaInk },
  { key: "photo", title: "Ticket", icon: Camera, bg: PALETTE.mintSoft, fg: PALETTE.mintInk },
];

const EPS = 0.01;
/** Color de texto de un balance: verde si le deben, melocotón si debe, gris si está exactamente en paz. */
export function balanceColor(net: number): string {
  if (net > EPS) return PALETTE.mintInk;
  if (net < -EPS) return PALETTE.peachInk;
  return "hsl(var(--muted-foreground))";
}

const BALANCE_MINT = "rgb(142 223 193)";
const BALANCE_PEACH = "rgb(244 197 166)";

/** Color de relleno (barras, puntos de leyenda): el pastel base, no el "ink" reservado para texto. */
function balanceFillColor(net: number): string {
  if (net > EPS) return BALANCE_MINT;
  if (net < -EPS) return BALANCE_PEACH;
  return "hsl(var(--muted-foreground) / 0.4)";
}

interface Props {
  data: GruposData;
  currentUserId: string;
  aiTrial?: AiTrial;
}

function fmtDay(iso: string) {
  return new Date(iso + "T12:00:00").toLocaleDateString("es-ES", {
    day: "numeric",
    month: "short",
  });
}

function ContributionBar({ pct, net }: { pct: number; net: number }) {
  return (
    <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full transition-all"
        style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: balanceFillColor(net) }}
      />
    </div>
  );
}

function Avatar({ name, email }: { name: string | null; email: string | null }) {
  const label = name?.[0] ?? email?.[0] ?? "?";
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
      {label.toUpperCase()}
    </span>
  );
}

/** Sustituye la captura por voz/ticket cuando ya no quedan pruebas gratis de IA. */
function GastoAiLocked() {
  return (
    <div className="rounded-2xl border border-dashed border-primary/30 bg-accent/40 p-6 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
        <Lock className="h-5 w-5" />
      </span>
      <p className="mt-3 text-sm font-semibold text-foreground">Has usado tus pruebas gratis</p>
      <p className="mt-1 text-xs text-muted-foreground">Hazte Nexo Plus para usarlo sin límite.</p>
      <Link
        href="/dashboard/plus"
        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
      >
        Ver Nexo Plus
      </Link>
    </div>
  );
}

// ─── Vista detalle de un grupo ────────────────────────────────────────────────

/**
 * Cuerpo de un grupo (resumen, balances, gastos compartidos, miembros), sin
 * la cabecera con nombre/menú de grupo. Se reutiliza tanto en la vista
 * "En conjunto" (dentro de GrupoDetail) como en la pestaña "Saldos" de
 * vacaciones, cuando un viaje está vinculado a un grupo.
 */
export function GrupoBody({ grupo, currentUserId, aiTrial }: { grupo: GrupoConDetalle; currentUserId: string; aiTrial?: AiTrial }) {
  const router = useRouter();
  const [showInvite, setShowInvite] = React.useState(false);
  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviting, setInviting] = React.useState(false);
  const [showAddGasto, setShowAddGasto] = React.useState(false);
  const [editingGastoId, setEditingGastoId] = React.useState<string | null>(null);
  const [deleteGastoId, setDeleteGastoId] = React.useState<string | null>(null);
  const [openGastoMenuId, setOpenGastoMenuId] = React.useState<string | null>(null);
  const [settling, setSettling] = React.useState<string | null>(null);
  const [settleConfirm, setSettleConfirm] = React.useState<{ userId: string; net: number; name: string | null } | null>(null);
  const [settleAddToMovements, setSettleAddToMovements] = React.useState(false);

  // Aportaciones al fondo común ("ingresos" del fondo)
  const [showAddAportacion, setShowAddAportacion] = React.useState(false);
  const [aportacionAmount, setAportacionAmount] = React.useState("");
  const [aportacionDesc, setAportacionDesc] = React.useState("");
  const [aportacionDate, setAportacionDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [addingAportacion, setAddingAportacion] = React.useState(false);
  const [deleteAportacionId, setDeleteAportacionId] = React.useState<string | null>(null);
  const [selectedFondoMonth, setSelectedFondoMonth] = React.useState(() => monthKey(new Date()));

  // Form state para añadir gasto
  const acceptedMembers = grupo.members.filter((m) => m.status === "accepted");
  const acceptedIds = acceptedMembers.map((m) => m.user_id);
  const acceptedIdsKey = acceptedIds.join(",");
  const [gastoDesc, setGastoDesc] = React.useState("");
  const [gastoAmount, setGastoAmount] = React.useState("");
  const [gastoDate, setGastoDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [gastoPaidBy, setGastoPaidBy] = React.useState(currentUserId);
  const [gastoParticipants, setGastoParticipants] = React.useState<string[]>(acceptedIds);
  const [gastoTipo, setGastoTipo] = React.useState<"repartido" | "bote">(grupo.fondo_comun ? "bote" : "repartido");
  const [addingGasto, setAddingGasto] = React.useState(false);

  // Captura por voz/ticket para añadir gasto
  const [gastoMethod, setGastoMethod] = React.useState<GastoMethod>("manual");
  const [gastoDetected, setGastoDetected] = React.useState(false);
  const [gastoAnalyzing, setGastoAnalyzing] = React.useState(false);
  const [gastoPreview, setGastoPreview] = React.useState<string | null>(null);
  const [gastoRecording, setGastoRecording] = React.useState(false);
  const gastoFileRef = React.useRef<HTMLInputElement>(null);
  const gastoCameraFileRef = React.useRef<HTMLInputElement>(null);
  const gastoMediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const gastoChunksRef = React.useRef<Blob[]>([]);
  const gastoMountedRef = React.useRef(true);
  const gastoPreviewUrlRef = React.useRef<string | null>(null);

  // Libera el micrófono/preview si el componente se desmonta a media captura.
  React.useEffect(() => {
    return () => {
      gastoMountedRef.current = false;
      const mr = gastoMediaRecorderRef.current;
      if (mr && mr.state !== "inactive") mr.stream.getTracks().forEach((t) => t.stop());
      if (gastoPreviewUrlRef.current) URL.revokeObjectURL(gastoPreviewUrlRef.current);
    };
  }, []);

  function pickGastoMethod(m: GastoMethod) {
    setGastoMethod(m);
    setGastoDetected(false);
    setGastoPreview(null);
    setGastoRecording(false);
  }

  function resetGastoCapture() {
    setGastoMethod("manual");
    setGastoDetected(false);
    setGastoPreview(null);
    setGastoRecording(false);
    setGastoTipo(grupo.fondo_comun ? "bote" : "repartido");
  }

  // Limpia el formulario completo (además de la captura IA): se usa al
  // cerrar el diálogo, tanto tras añadir/editar con éxito como al cancelar,
  // para que un gasto en edición no deje datos a medio rellenar en la
  // siguiente vez que se abra para añadir uno nuevo.
  function resetGastoForm() {
    setEditingGastoId(null);
    setGastoDesc("");
    setGastoAmount("");
    setGastoDate(new Date().toISOString().slice(0, 10));
    setGastoPaidBy(currentUserId);
    setGastoParticipants(acceptedIds);
    resetGastoCapture();
  }

  function openEditGasto(gasto: GrupoConDetalle["gastos"][number]) {
    setEditingGastoId(gasto.id);
    setGastoDesc(gasto.description);
    setGastoAmount(String(gasto.amount));
    setGastoDate(gasto.occurred_at.slice(0, 10));
    setGastoPaidBy(gasto.paid_by);
    setGastoTipo(gasto.tipo);
    setGastoParticipants(gasto.partes.map((p) => p.user_id));
    setGastoMethod("manual");
    setGastoDetected(false);
    setGastoPreview(null);
    setShowAddGasto(true);
  }

  async function analyzeGastoPhoto(file: File) {
    if (gastoPreviewUrlRef.current) URL.revokeObjectURL(gastoPreviewUrlRef.current);
    const url = URL.createObjectURL(file);
    gastoPreviewUrlRef.current = url;
    setGastoPreview(url);
    setGastoAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await aiFetch("/api/ticket", fd);
      const json = await res.json();
      if (!gastoMountedRef.current) return;
      if (!res.ok) {
        if (json.upgradeRequired) upgradeToast(json.error, router);
        else toast.error(json.error ?? "No se pudo analizar el ticket");
        return;
      }
      const d = json.data;
      if (d.comercio) setGastoDesc(d.comercio);
      if (d.importe) setGastoAmount(String(d.importe));
      if (d.fecha) setGastoDate(d.fecha);
      setGastoDetected(true);
      toast.success("Ticket analizado con IA. Revisa los datos");
    } catch {
      if (gastoMountedRef.current) toast.error("Error de conexión al analizar el ticket");
    } finally {
      if (gastoMountedRef.current) setGastoAnalyzing(false);
    }
  }

  async function startGastoRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      gastoChunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) gastoChunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        analyzeGastoVoice(new Blob(gastoChunksRef.current, { type: mr.mimeType || "audio/webm" }));
      };
      gastoMediaRecorderRef.current = mr;
      mr.start();
      setGastoRecording(true);
    } catch {
      toast.error("No se pudo acceder al micrófono. Revisa los permisos.");
    }
  }

  function stopGastoRecording() {
    gastoMediaRecorderRef.current?.stop();
    setGastoRecording(false);
  }

  async function analyzeGastoVoice(blob: Blob) {
    setGastoAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append("file", blob, "audio.webm");
      const res = await aiFetch("/api/voice", fd);
      const json = await res.json();
      if (!gastoMountedRef.current) return;
      if (!res.ok) {
        if (json.upgradeRequired) upgradeToast(json.error, router);
        else toast.error(json.error ?? "No se pudo procesar la voz");
        return;
      }
      const d = json.data;
      if (d.comercio) setGastoDesc(d.comercio);
      if (d.importe) setGastoAmount(String(d.importe));
      if (d.fecha) setGastoDate(d.fecha);
      setGastoDetected(true);
      toast.success(`Entendido: "${json.transcript}"`);
    } catch {
      if (gastoMountedRef.current) toast.error("Error de conexión al procesar la voz");
    } finally {
      if (gastoMountedRef.current) setGastoAnalyzing(false);
    }
  }

  const showGastoCapture = gastoMethod !== "manual" && !gastoDetected;

  // Si se acepta un nuevo miembro (o alguien deja el grupo) mientras el
  // formulario de gasto sigue abierto, se resincroniza la lista de
  // participantes: se añaden los nuevos y se quitan los que ya no están,
  // conservando lo que la usuaria haya marcado/desmarcado a mano.
  React.useEffect(() => {
    setGastoParticipants((prev) => {
      const stillValid = prev.filter((id) => acceptedIds.includes(id));
      const newIds = acceptedIds.filter((id) => !prev.includes(id));
      if (newIds.length === 0 && stillValid.length === prev.length) return prev;
      return [...stillValid, ...newIds];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptedIdsKey]);

  const toggleParticipant = (uid: string) => {
    setGastoParticipants((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  async function handleInvite() {
    if (!inviteEmail.trim()) return;
    setInviting(true);
    try {
      const res = await inviteGrupoMember(grupo.id, inviteEmail.trim());
      if (res.ok) {
        toast.success("Invitación enviada");
        setInviteEmail("");
        setShowInvite(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al invitar");
    } finally {
      setInviting(false);
    }
  }

  async function handleSaveGasto() {
    if (!gastoDesc.trim()) return;
    if (gastoTipo === "repartido" && gastoParticipants.length === 0) return;
    // El input tiene min="0.01", pero al no ir dentro de un <form> con submit
    // esa validación nativa no se aplica: se comprueba aquí a mano.
    if (!(Number(gastoAmount) > 0)) { toast.error("Indica un importe válido"); return; }
    setAddingGasto(true);
    try {
      const payload = {
        grupoId: grupo.id,
        description: gastoDesc.trim(),
        amount: Number(gastoAmount),
        occurredAt: gastoDate,
        paidBy: gastoPaidBy,
        tipo: gastoTipo,
        participantIds: gastoTipo === "bote" ? [] : gastoParticipants,
      };
      const res = editingGastoId
        ? await updateGrupoGasto({ ...payload, gastoId: editingGastoId })
        : await addGrupoGasto(payload);
      if (res.ok) {
        toast.success(editingGastoId ? "Gasto actualizado" : "Gasto añadido");
        setShowAddGasto(false);
        resetGastoForm();
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al guardar el gasto");
    } finally {
      setAddingGasto(false);
    }
  }

  async function handleDeleteGasto() {
    if (!deleteGastoId) return;
    try {
      const res = await deleteGrupoGasto(deleteGastoId);
      if (res.ok) {
        toast.success("Gasto eliminado");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al eliminar");
    } finally {
      setDeleteGastoId(null);
    }
  }

  function resetAportacionForm() {
    setAportacionAmount("");
    setAportacionDesc("");
    setAportacionDate(new Date().toISOString().slice(0, 10));
  }

  async function handleSaveAportacion() {
    if (!(Number(aportacionAmount) > 0)) { toast.error("Indica un importe válido"); return; }
    setAddingAportacion(true);
    try {
      const res = await addGrupoAportacion({
        grupoId: grupo.id,
        amount: Number(aportacionAmount),
        description: aportacionDesc.trim() || undefined,
        occurredAt: aportacionDate,
      });
      if (res.ok) {
        toast.success("Aportación añadida");
        setShowAddAportacion(false);
        resetAportacionForm();
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al guardar la aportación");
    } finally {
      setAddingAportacion(false);
    }
  }

  async function handleDeleteAportacion() {
    if (!deleteAportacionId) return;
    try {
      const res = await deleteGrupoAportacion(deleteAportacionId);
      if (res.ok) {
        toast.success("Aportación eliminada");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al eliminar");
    } finally {
      setDeleteAportacionId(null);
    }
  }

  async function handleSettle(otherUserId: string, net: number, addToMovements: boolean) {
    setSettling(otherUserId);
    try {
      const res = await settleWithMember(grupo.id, otherUserId, net);
      if (res.ok && addToMovements && Math.abs(net) >= 0.01) {
        const otherName = grupo.members.find((m) => m.user_id === otherUserId)?.display_name
          ?? grupo.members.find((m) => m.user_id === otherUserId)?.email
          ?? "compañero";
        await createTransaction({
          type: net < 0 ? "expense" : "income",
          amount: Math.abs(net),
          category: net < 0 ? "otros" : null,
          description: `${net < 0 ? "Pago a" : "Cobro de"} ${otherName} - ${grupo.name}`,
          source: "manual",
        });
      }
      if (res.ok) {
        toast.success("Saldado");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al saldar");
    } finally {
      setSettling(null);
    }
  }

  const nonZeroBalances = grupo.balances.filter((b) => Math.abs(b.net) >= 0.01);

  const acceptedAll = grupo.members.filter((m) => m.status === "accepted");
  // Los gastos "del fondo común" no se reparten ni generan deuda: se
  // excluyen del resumen de aportaciones y balances (solo aparecen en el listado).
  const repartidoGastos = grupo.gastos.filter((g) => g.tipo !== "bote");
  const totalGastado = repartidoGastos.reduce((a, g) => a + g.amount, 0);

  const memberStats = acceptedAll.map((m) => {
    const paid = repartidoGastos
      .filter((g) => g.paid_by === m.user_id)
      .reduce((a, g) => a + g.amount, 0);
    // Lo que debería haber pagado = suma de sus partes en todos los gastos en que participa
    const shouldPay = repartidoGastos
      .flatMap((g) => g.partes)
      .filter((p) => p.user_id === m.user_id)
      .reduce((a, p) => a + p.amount, 0);
    return {
      user_id: m.user_id,
      display_name: m.display_name,
      email: m.email,
      paid,
      shouldPay,
      pct: totalGastado > 0 ? (paid / totalGastado) * 100 : 0,
      net: paid - shouldPay,
    };
  });

  const fondoComunPct =
    grupo.fondo_comun_total && grupo.fondo_comun_total > 0
      ? Math.min((grupo.fondoComunGastado / grupo.fondo_comun_total) * 100, 100)
      : null;

  // Dashboard del fondo común: muestra el fondo como una cuenta propia, con
  // las aportaciones como "ingresos" y los gastos "del bote" (que ya salen
  // de él) como "gastos". Los gastos repartidos quedan fuera: esos no tocan
  // el fondo, van aparte en "Resumen visual" y "Balances".
  const boteGastos = grupo.gastos.filter((g) => g.tipo === "bote");
  const totalAportado = grupo.aportaciones.reduce((a, ap) => a + ap.amount, 0);
  const saldoFondo = totalAportado - grupo.fondoComunGastado;
  const showFondoDashboard = grupo.fondo_comun || grupo.fondoComunGastado > 0 || grupo.aportaciones.length > 0;

  // Últimos 6 meses para la gráfica de balance del fondo.
  const chartMonthKeys = Array.from({ length: 6 }, (_, i) => {
    const d = subMonths(startOfMonth(new Date()), 5 - i);
    return { key: monthKey(d), date: d };
  });
  const fondoChartData = chartMonthKeys.map(({ key, date }) => {
    const ingresos = grupo.aportaciones.filter((a) => a.occurred_at.slice(0, 7) === key).reduce((a, ap) => a + ap.amount, 0);
    const gastos = boteGastos.filter((g) => g.occurred_at.slice(0, 7) === key).reduce((a, g) => a + g.amount, 0);
    return { month: monthShort(date), ingresos, gastos, ahorro: ingresos - gastos };
  });

  // Ahorro (ingresos - gastos) del mes en curso, para el aviso bajo la gráfica.
  const ahorroMesActual = fondoChartData[fondoChartData.length - 1]?.ahorro ?? 0;

  // Opciones del selector de mes (últimos 12, recientes primero).
  const fondoMonthOptions = Array.from({ length: 12 }, (_, i) => {
    const d = subMonths(startOfMonth(new Date()), i);
    return { value: monthKey(d), label: `${monthShort(d)} ${d.getFullYear()}` };
  });

  type FondoMovimiento = {
    id: string;
    type: "aportacion" | "gasto";
    amount: number;
    description: string;
    date: string;
    who: string;
    ownerId: string;
  };
  const fondoMovimientos: FondoMovimiento[] = [
    ...grupo.aportaciones
      .filter((a) => a.occurred_at.slice(0, 7) === selectedFondoMonth)
      .map((a) => ({
        id: a.id,
        type: "aportacion" as const,
        amount: a.amount,
        description: a.description ?? "Aportación",
        date: a.occurred_at,
        who: a.user_id === currentUserId ? "Yo" : (a.display_name ?? a.email ?? "Alguien"),
        ownerId: a.user_id,
      })),
    ...boteGastos
      .filter((g) => g.occurred_at.slice(0, 7) === selectedFondoMonth)
      .map((g) => ({
        id: g.id,
        type: "gasto" as const,
        amount: g.amount,
        description: g.description,
        date: g.occurred_at,
        who: g.paid_by === currentUserId ? "Yo" : (g.paid_by_name ?? "Alguien"),
        ownerId: g.paid_by,
      })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  // Card de miembros: se define aparte porque, cuando hay dashboard de fondo
  // común, se coloca como 3ª card de su columna lateral (en vez de como
  // sección propia a lo ancho), igual que la referencia visual pedida.
  const miembrosCard = (
    <section className="rounded-3xl border border-border/60 bg-card p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Miembros
        </h2>
        <button
          onClick={() => setShowInvite((v) => !v)}
          className="flex items-center gap-1.5 text-sm font-semibold text-primary hover:text-primary/80"
        >
          <UserPlus className="h-4 w-4" />
          Invitar persona
        </button>
      </div>

      {showInvite && (
        <div className="mb-4 flex gap-2">
          <input
            autoFocus
            type="email"
            placeholder="Email de Nexo"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleInvite(); }}
            className="min-w-0 flex-1 rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary/50"
          />
          <button
            onClick={handleInvite}
            disabled={inviting || !inviteEmail.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
          </button>
          <button
            onClick={() => { setShowInvite(false); setInviteEmail(""); }}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <ul className="space-y-3">
        {grupo.members.map((m) => (
          <li key={m.id} className="flex items-center gap-3">
            <Avatar name={m.display_name} email={m.email} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">
                {m.user_id === currentUserId
                  ? "Yo"
                  : (m.display_name ?? m.email ?? "Usuario")}
              </p>
              {m.status !== "accepted" && (
                <p className="text-xs text-muted-foreground">
                  {m.status === "pending" ? "Pendiente" : "Rechazado"}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div className="space-y-6">
      {/* Fondo común: saldo, gráfica y ahorro en 3 columnas (saldo | gráfica | ahorro),
          con movimientos e miembros apilados bajo cada una */}
      {showFondoDashboard && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
          {/* Columna izquierda (1/4): saldo del fondo */}
          <div className="lg:col-span-1">
            <section className="rounded-3xl border border-border/60 bg-card p-6 shadow-sm">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-primary">
                  <Wallet className="h-[18px] w-[18px]" />
                </span>
                <p className="text-sm font-bold text-foreground">Fondo común</p>
              </div>
              <p className="mt-4 text-3xl font-extrabold tracking-tight" style={{ color: balanceColor(saldoFondo) }}>
                {formatEUR(saldoFondo)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Saldo actual entre {acceptedAll.length} {acceptedAll.length === 1 ? "miembro" : "miembros"}
              </p>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-muted/70 px-4 py-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Ingresos</p>
                  <p className="mt-1 text-base font-bold" style={{ color: PALETTE.lilaInk }}>{formatEUR(totalAportado)}</p>
                </div>
                <div className="rounded-2xl bg-muted/70 px-4 py-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Gastos</p>
                  <p className="mt-1 text-base font-bold text-foreground">{formatEUR(grupo.fondoComunGastado)}</p>
                </div>
              </div>
              <button
                onClick={() => { resetAportacionForm(); setShowAddAportacion(true); }}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 hover:bg-primary/90"
              >
                <Plus className="h-4 w-4" /> Añadir aportación
              </button>
            </section>
          </div>

          {/* Columna central (2/4, ancha): gráfica + histórico del mes */}
          <div className="space-y-6 lg:col-span-2">
            <section className="rounded-3xl border border-border/60 bg-card p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-foreground">Ingresos y gastos del fondo</h2>
                  <p className="text-xs text-muted-foreground">Últimos 6 meses</p>
                </div>
                <div className="flex items-center gap-4 text-xs font-semibold text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PALETTE.lila }} />
                    Ingresos
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PALETTE.mint }} />
                    Gastos
                  </span>
                </div>
              </div>
              <div className="mt-4">
                <IncomeExpenseBars
                  data={fondoChartData.map((d) => ({ month: d.month, income: d.ingresos, expense: d.gastos }))}
                />
              </div>
              <p className="mt-3 text-sm font-semibold" style={{ color: balanceColor(ahorroMesActual) }}>
                {ahorroMesActual >= 0 ? "Has ahorrado " : "Has gastado "}
                {formatEUR(Math.abs(ahorroMesActual))}
                {ahorroMesActual >= 0 ? " este mes" : " de más este mes"}
              </p>
            </section>

            <section className="min-w-0 rounded-3xl border border-border/60 bg-card p-6 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-base font-bold text-foreground">Movimientos del fondo</h2>
                <MonthYearPicker
                  value={selectedFondoMonth}
                  onValueChange={setSelectedFondoMonth}
                  options={fondoMonthOptions}
                  className="w-full justify-between sm:w-auto sm:justify-start"
                />
              </div>

              {fondoMovimientos.length === 0 ? (
                <p className="mt-5 text-sm text-muted-foreground">Sin movimientos este mes.</p>
              ) : (
                <ul className="mt-2 divide-y divide-border/60">
                  {fondoMovimientos.map((mv) => (
                    <li key={`${mv.type}-${mv.id}`} className="flex min-w-0 items-center gap-3 py-3">
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
                        style={
                          mv.type === "aportacion"
                            ? { backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }
                            : { backgroundColor: PALETTE.peachSoft, color: PALETTE.peachInk }
                        }
                      >
                        {mv.type === "aportacion" ? <Banknote className="h-[18px] w-[18px]" /> : <CreditCard className="h-[18px] w-[18px]" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground">{mv.description}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {fmtDay(mv.date)} · {mv.who}
                        </p>
                      </div>
                      <span
                        className="shrink-0 text-sm font-bold"
                        style={{ color: mv.type === "aportacion" ? PALETTE.lilaInk : PALETTE.peachInk }}
                      >
                        {mv.type === "aportacion" ? "+" : "−"}{formatEUR(mv.amount)}
                      </span>
                      {mv.type === "aportacion" && mv.ownerId === currentUserId && (
                        <button
                          onClick={() => setDeleteAportacionId(mv.id)}
                          className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label="Eliminar aportación"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Columna derecha (1/4): ahorro y miembros */}
          <div className="space-y-6 lg:col-span-1">
            <section
              className="rounded-3xl border border-border/60 p-6 shadow-sm"
              style={{ background: `linear-gradient(135deg, ${PALETTE.lilaSoft}, hsl(var(--card)))` }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-foreground">Ahorro del fondo</h3>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ backgroundColor: PALETTE.lila, color: "#fff" }}>
                  <PiggyBank className="h-[18px] w-[18px]" />
                </span>
              </div>
              {grupo.fondo_comun_total ? (
                <>
                  <div className="mt-3 flex items-center gap-2">
                    <p className="text-2xl font-extrabold tracking-tight text-foreground">
                      {formatEUR(Math.max(grupo.fondo_comun_total - grupo.fondoComunGastado, 0))}
                    </p>
                    <span
                      className="rounded-full bg-card/70 px-2 py-0.5 text-[11px] font-bold"
                      style={{ color: PALETTE.lilaInk }}
                    >
                      {Math.round(fondoComunPct ?? 0)}%
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-muted-foreground">de {formatEUR(grupo.fondo_comun_total)}</p>
                  <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-card/70">
                    <div className="h-full rounded-full" style={{ width: `${fondoComunPct ?? 0}%`, backgroundColor: PALETTE.lila }} />
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {Math.round(fondoComunPct ?? 0)}% del fondo gastado
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-3 text-2xl font-extrabold tracking-tight text-foreground">{formatEUR(grupo.fondoComunGastado)}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Gastado del fondo. Define un importe total para ver el % restante.</p>
                </>
              )}
            </section>

            {miembrosCard}
          </div>
        </div>
      )}

      {/* Modal añadir aportación */}
      <Dialog
        open={showAddAportacion}
        onOpenChange={(open) => { setShowAddAportacion(open); if (!open) resetAportacionForm(); }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Añadir aportación</DialogTitle>
            <DialogDescription className="sr-only">Registra una aportación propia al fondo común</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <input
              autoFocus
              placeholder="Descripción (opcional)"
              value={aportacionDesc}
              onChange={(e) => setAportacionDesc(e.target.value)}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary/50"
            />
            <div className="flex gap-2">
              <input
                type="number"
                placeholder="Importe (€)"
                min="0.01"
                step="0.01"
                value={aportacionAmount}
                onChange={(e) => setAportacionAmount(e.target.value)}
                className="w-1/2 rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary/50"
              />
              <DatePicker
                value={aportacionDate}
                onChange={setAportacionDate}
                showIcon={false}
                formatStr="d MMM"
                className="w-1/2 px-3 py-2"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => { setShowAddAportacion(false); resetAportacionForm(); }}
                className="flex-1 rounded-xl border border-border py-2 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                onClick={handleSaveAportacion}
                disabled={addingAportacion || !(Number(aportacionAmount) > 0)}
                className="flex-1 rounded-xl bg-primary py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {addingAportacion ? "Guardando..." : "Guardar"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal confirmar borrar aportación */}
      {deleteAportacionId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-xl">
            <h4 className="text-base font-bold text-foreground">¿Eliminar aportación?</h4>
            <p className="mt-1.5 text-sm text-muted-foreground">Esta acción no se puede deshacer.</p>
            <div className="mt-5 flex gap-3">
              <button
                onClick={() => setDeleteAportacionId(null)}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                onClick={handleDeleteAportacion}
                className="flex-1 rounded-xl bg-red-500 py-2.5 text-sm font-semibold text-white hover:bg-red-600"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resumen visual */}
      {totalGastado > 0 && (
        <section className="rounded-3xl border border-border/60 bg-card p-6 shadow-sm">
          {/* Total */}
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Total repartido
            </p>
            <p className="mt-0.5 text-3xl font-extrabold tracking-tight text-foreground">
              {formatEUR(totalGastado)}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">Sin contar el fondo común</p>
          </div>

          {/* Barras por persona */}
          <div className="space-y-4">
            {memberStats
              .sort((a, b) => b.paid - a.paid)
              .map((m) => {
                const isPositive = m.net >= 0;
                return (
                  <div key={m.user_id}>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Avatar name={m.display_name} email={m.email} />
                        <span className="truncate text-sm font-semibold text-foreground">
                          {m.user_id === currentUserId ? "Yo" : (m.display_name ?? m.email)}
                        </span>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="text-sm font-bold text-foreground">
                          {formatEUR(m.paid)}
                        </span>
                        {Math.abs(m.net) >= 0.01 && (
                          <span
                            className="ml-2 text-xs font-semibold"
                            style={{ color: balanceColor(m.net) }}
                          >
                            {isPositive ? "+" : ""}{formatEUR(m.net)}
                          </span>
                        )}
                      </div>
                    </div>
                    {/* Barra */}
                    <ContributionBar pct={m.pct} net={m.net} />
                  </div>
                );
              })}
          </div>

          {/* Leyenda */}
          <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: BALANCE_MINT }} />
              Pagó de más
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: BALANCE_PEACH }} />
              Pagó de menos
            </span>
          </div>
        </section>
      )}

      {/* Balances */}
      {nonZeroBalances.length > 0 && (
        <section className="rounded-3xl border border-border/60 bg-card p-6 shadow-sm">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Balances
          </h2>
          <ul className="space-y-3">
            {grupo.balances.map((b) => (
              <li key={b.user_id} className="flex items-center gap-3">
                <Avatar name={b.display_name} email={b.email} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {b.display_name ?? b.email}
                  </p>
                  <p
                    className={`text-xs font-medium ${Math.abs(b.net) < 0.01 ? "text-muted-foreground" : ""}`}
                    style={Math.abs(b.net) < 0.01 ? undefined : { color: balanceColor(b.net) }}
                  >
                    {Math.abs(b.net) < 0.01
                      ? "En paz"
                      : b.net > 0
                        ? `Te debe ${formatEUR(b.net)}`
                        : `Le debes ${formatEUR(Math.abs(b.net))}`}
                  </p>
                </div>
                {Math.abs(b.net) >= 0.01 && (
                  <button
                    onClick={() => { setSettleAddToMovements(false); setSettleConfirm({ userId: b.user_id, net: b.net, name: b.display_name ?? b.email }); }}
                    className="shrink-0 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
                  >
                    Saldar
                  </button>
                )}
              </li>
            ))}
            {grupo.balances.every((b) => Math.abs(b.net) < 0.01) && (
              <p className="text-sm text-muted-foreground">Todo saldado</p>
            )}
          </ul>
        </section>
      )}

      {/* Gastos */}
      <section className="min-w-0 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
        <div className="flex items-center justify-between px-6 pt-6 pb-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Gastos
          </h2>
          <button
            onClick={() => { resetGastoForm(); setShowAddGasto(true); }}
            className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            Añadir gasto
          </button>
        </div>

        {/* Modal añadir/editar gasto */}
        <Dialog
          open={showAddGasto}
          onOpenChange={(open) => { setShowAddGasto(open); if (!open) resetGastoForm(); }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editingGastoId ? "Editar gasto" : "Añadir gasto"}</DialogTitle>
              <DialogDescription className="sr-only">Registra un gasto del grupo</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {/* Selector de método (solo al añadir; al editar se hace a mano) */}
              {!editingGastoId && (
              <div className="grid grid-cols-3 gap-2">
                {gastoMethods.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => pickGastoMethod(m.key)}
                    className={`flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-center transition-colors ${
                      gastoMethod === m.key ? "border-primary/50 ring-2 ring-primary/20" : "border-border bg-card"
                    }`}
                  >
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ backgroundColor: m.bg, color: m.fg }}>
                      <m.icon className="h-4 w-4" />
                    </span>
                    <span className="text-xs font-semibold text-foreground">{m.title}</span>
                  </button>
                ))}
              </div>
              )}

              {showGastoCapture && gastoMethod === "photo" && aiTrial && aiTrial.ticket <= 0 ? (
                <GastoAiLocked />
              ) : showGastoCapture && gastoMethod === "photo" ? (
                <div className="rounded-2xl border border-dashed border-primary/30 bg-accent/40 p-6 text-center">
                  <input
                    ref={gastoFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) analyzeGastoPhoto(f); }}
                  />
                  <input
                    ref={gastoCameraFileRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) analyzeGastoPhoto(f); }}
                  />
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.mintSoft, color: PALETTE.mintInk }}>
                    {gastoAnalyzing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
                  </span>
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    {gastoAnalyzing ? "Analizando el ticket con IA…" : "Sube o haz una foto del ticket"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">Extraemos comercio, importe y fecha.</p>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        disabled={gastoAnalyzing}
                        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                      >
                        <Upload className="h-4 w-4" /> {gastoAnalyzing ? "Procesando…" : "Añadir foto"}
                        {!gastoAnalyzing && <ChevronDown className="h-4 w-4 opacity-80" />}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="center">
                      <DropdownMenuItem onSelect={() => gastoCameraFileRef.current?.click()} className="cursor-pointer gap-2 py-2.5">
                        <Camera className="h-4 w-4" /> Hacer foto
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => gastoFileRef.current?.click()} className="cursor-pointer gap-2 py-2.5">
                        <Upload className="h-4 w-4" /> Elegir de galería
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ) : showGastoCapture && gastoMethod === "voice" && aiTrial && aiTrial.voice <= 0 ? (
                <GastoAiLocked />
              ) : showGastoCapture && gastoMethod === "voice" ? (
                <div className="rounded-2xl border border-dashed border-primary/30 bg-accent/40 p-6 text-center">
                  <span className="relative mx-auto flex h-12 w-12 items-center justify-center rounded-2xl" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
                    {gastoRecording && <span className="absolute inset-0 animate-ping rounded-2xl" style={{ backgroundColor: PALETTE.lila, opacity: 0.4 }} />}
                    {gastoAnalyzing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Mic className="relative h-5 w-5" />}
                  </span>
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    {gastoAnalyzing ? "Transcribiendo con IA…" : gastoRecording ? "Escuchando… habla ahora" : "Pulsa y di el gasto en alto"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">Ej: &ldquo;Cena del sábado, 40 euros&rdquo;.</p>
                  {!gastoRecording ? (
                    <button
                      type="button"
                      onClick={startGastoRecording}
                      disabled={gastoAnalyzing}
                      className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                    >
                      <Mic className="h-4 w-4" /> {gastoAnalyzing ? "Procesando…" : "Empezar a hablar"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopGastoRecording}
                      className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#C2496B] px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
                    >
                      <Square className="h-4 w-4" /> Detener y analizar
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {gastoDetected && (
                    <div className="flex items-center gap-3 rounded-xl bg-accent/40 px-3 py-2">
                      {gastoPreview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={gastoPreview} alt="Ticket" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
                      ) : (
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: PALETTE.lilaSoft, color: PALETTE.lilaInk }}>
                          <Mic className="h-4 w-4" />
                        </span>
                      )}
                      <p className="text-xs font-medium text-foreground">Detectado con IA. Revisa los datos antes de guardar</p>
                    </div>
                  )}
                  <input
                    autoFocus={gastoMethod === "manual"}
                    placeholder="Descripción"
                    value={gastoDesc}
                    onChange={(e) => setGastoDesc(e.target.value)}
                    className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary/50"
                  />
                  <div className="flex gap-2">
                    <input
                      type="number"
                      placeholder="Importe (€)"
                      min="0.01"
                      step="0.01"
                      value={gastoAmount}
                      onChange={(e) => setGastoAmount(e.target.value)}
                      className="w-1/2 rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary/50"
                    />
                    <DatePicker
                      value={gastoDate}
                      onChange={setGastoDate}
                      showIcon={false}
                      formatStr="d MMM"
                      className="w-1/2 px-3 py-2"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <label htmlFor="gasto-bote-toggle" className="cursor-pointer">
                        <span className="block text-sm font-medium text-foreground">Del fondo común</span>
                        <span className="block text-xs text-muted-foreground">No se reparte entre los miembros</span>
                      </label>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label="Qué es un gasto del fondo común"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-72 rounded-2xl">
                          <p className="text-sm font-bold text-foreground">¿Qué es un gasto del fondo común?</p>
                          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                            Úsalo cuando el gasto ya está pagado con dinero de un fondo común que habéis
                            aportado antes entre todos. Se apunta igual, pero no se le asigna un pagador
                            ni participantes: no genera deuda ni afecta a los balances del grupo.
                          </p>
                        </PopoverContent>
                      </Popover>
                    </div>
                    <Switch
                      id="gasto-bote-toggle"
                      checked={gastoTipo === "bote"}
                      onCheckedChange={(checked) => setGastoTipo(checked ? "bote" : "repartido")}
                      className="shrink-0"
                    />
                  </div>

                  {gastoTipo === "repartido" && (
                    <>
                      <FormSelect
                        value={gastoPaidBy}
                        onValueChange={setGastoPaidBy}
                        options={acceptedMembers.map((m) => ({
                          value: m.user_id,
                          label: m.user_id === currentUserId ? "Yo" : (m.display_name ?? m.email ?? m.user_id),
                        }))}
                      />
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-muted-foreground">Participan:</p>
                        <div className="flex flex-wrap gap-2">
                          {acceptedMembers.map((m) => {
                            const checked = gastoParticipants.includes(m.user_id);
                            return (
                              <button
                                key={m.user_id}
                                type="button"
                                onClick={() => toggleParticipant(m.user_id)}
                                className={`rounded-xl border px-3 py-1 text-xs font-medium transition-colors ${
                                  checked
                                    ? "border-primary bg-primary/10 text-primary"
                                    : "border-border bg-card text-muted-foreground"
                                }`}
                              >
                                {m.user_id === currentUserId ? "Yo" : (m.display_name ?? m.email)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => { setShowAddGasto(false); resetGastoForm(); }}
                  className="flex-1 rounded-xl border border-border py-2 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleSaveGasto}
                  disabled={addingGasto || gastoAnalyzing || !gastoDesc.trim() || !(Number(gastoAmount) > 0) || (gastoTipo === "repartido" && gastoParticipants.length === 0)}
                  className="flex-1 rounded-xl bg-primary py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {addingGasto ? "Guardando..." : editingGastoId ? "Guardar cambios" : "Guardar"}
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {grupo.gastos.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-muted-foreground">No hay gastos aún.</p>
        ) : (
          <ul className="divide-y divide-border/60 px-6 pb-2">
            {grupo.gastos.map((gasto) => {
              const isBote = gasto.tipo === "bote";
              const myPart = gasto.partes.find((p) => p.user_id === currentUserId);
              const participants = gasto.partes.map((p) => p.display_name ?? p.email ?? p.user_id);
              return (
                <li key={gasto.id} className="flex min-w-0 items-start gap-3 py-3.5">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${isBote ? "" : "bg-primary/10"}`}
                    style={isBote ? { backgroundColor: PALETTE.peachSoft, color: PALETTE.peachInk } : undefined}
                  >
                    <CreditCard className={`h-5 w-5 ${isBote ? "" : "text-primary"}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {gasto.description}
                      </p>
                      <span className="shrink-0 text-sm font-bold text-foreground">
                        {formatEUR(gasto.amount)}
                      </span>
                    </div>
                    {isBote ? (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {fmtDay(gasto.occurred_at)} · Del fondo común
                      </p>
                    ) : (
                      <>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {fmtDay(gasto.occurred_at)} · Pagó {gasto.paid_by === currentUserId ? "yo" : (gasto.paid_by_name ?? "?")}
                          {myPart && (
                            <span className={myPart.settled ? " · Saldado" : ` · Tu parte: ${formatEUR(myPart.amount)}`} />
                          )}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground/70">
                          {participants.join(", ")}
                        </p>
                      </>
                    )}
                  </div>
                  {gasto.paid_by === currentUserId && (
                    <Popover
                      open={openGastoMenuId === gasto.id}
                      onOpenChange={(o) => setOpenGastoMenuId(o ? gasto.id : null)}
                    >
                      <PopoverTrigger asChild>
                        <button
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label="Opciones del gasto"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-40 rounded-2xl p-1">
                        <button
                          onClick={() => { setOpenGastoMenuId(null); openEditGasto(gasto); }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                        >
                          <Pencil className="h-4 w-4" /> Editar
                        </button>
                        <button
                          onClick={() => { setOpenGastoMenuId(null); setDeleteGastoId(gasto.id); }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-[#C2496B] hover:bg-muted"
                        >
                          <Trash2 className="h-4 w-4" /> Eliminar
                        </button>
                      </PopoverContent>
                    </Popover>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Miembros (si hay dashboard de fondo, va como 3ª card de la columna lateral) */}
      {!showFondoDashboard && miembrosCard}

      {/* Modal confirmar saldar */}
      {settleConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-xl">
            <div className="flex flex-col items-center text-center">
              <span
                className="flex h-16 w-16 items-center justify-center rounded-2xl"
                style={{ backgroundColor: PALETTE.mintSoft, color: PALETTE.mintInk }}
              >
                <Handshake className="h-8 w-8" />
              </span>
              <h4 className="mt-3 text-xl font-bold text-foreground">¿Marcar como saldado?</h4>
              <p className="mt-2.5 text-sm leading-relaxed text-foreground/80">
                Se registrará este pago para saldar el balance.
                {" "}<span className="font-semibold text-foreground">
                  {settleConfirm.net < 0
                    ? `Debes ${formatEUR(Math.abs(settleConfirm.net))} a ${settleConfirm.name ?? "esta persona"}.`
                    : `Te deben ${formatEUR(settleConfirm.net)} de ${settleConfirm.name ?? "esta persona"}.`}
                </span>
              </p>
            </div>
            <label className="mt-5 flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-muted/30 px-3.5 py-3">
              <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={settleAddToMovements}
                  onChange={(e) => setSettleAddToMovements(e.target.checked)}
                  className="peer h-4 w-4 shrink-0 cursor-pointer appearance-none rounded border border-border checked:border-primary checked:bg-primary"
                />
                <Check className="pointer-events-none absolute h-3 w-3 text-white opacity-0 peer-checked:opacity-100" />
              </span>
              <span className="text-xs font-medium text-foreground">
                Añadir {formatEUR(Math.abs(settleConfirm.net))} a mis movimientos
                {settleConfirm.net < 0 ? " (gasto)" : " (ingreso)"}
              </span>
            </label>
            <div className="mt-6 flex gap-3">
              <button
                onClick={() => setSettleConfirm(null)}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                onClick={async () => {
                  const { userId, net } = settleConfirm;
                  setSettleConfirm(null);
                  await handleSettle(userId, net, settleAddToMovements);
                }}
                disabled={settling === settleConfirm.userId}
                className="flex-1 rounded-xl bg-primary py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {settling ? "..." : "Confirmar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal confirmar borrar gasto */}
      {deleteGastoId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-xl">
            <h4 className="text-base font-bold text-foreground">¿Eliminar gasto?</h4>
            <p className="mt-1.5 text-sm text-muted-foreground">Esta acción no se puede deshacer.</p>
            <div className="mt-5 flex gap-3">
              <button
                onClick={() => setDeleteGastoId(null)}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                onClick={handleDeleteGasto}
                className="flex-1 rounded-xl bg-red-500 py-2.5 text-sm font-semibold text-white hover:bg-red-600"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Cabecera (nombre editable + menú) + cuerpo de un grupo, para la vista "En conjunto". */
function GrupoDetail({
  grupo,
  currentUserId,
  aiTrial,
  onBack,
}: {
  grupo: GrupoConDetalle;
  currentUserId: string;
  aiTrial?: AiTrial;
  onBack: () => void;
}) {
  const router = useRouter();
  const [leaving, setLeaving] = React.useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = React.useState(false);
  const [showMenu, setShowMenu] = React.useState(false);
  const [editingName, setEditingName] = React.useState(false);
  const [nameValue, setNameValue] = React.useState(grupo.name);
  const [savingName, setSavingName] = React.useState(false);
  const [showFondoComun, setShowFondoComun] = React.useState(false);
  const [fondoComunEnabled, setFondoComunEnabled] = React.useState(grupo.fondo_comun);
  const [fondoComunTotalValue, setFondoComunTotalValue] = React.useState(
    grupo.fondo_comun_total ? String(grupo.fondo_comun_total) : "",
  );
  const [savingFondoComun, setSavingFondoComun] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    function handler(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  async function handleSaveName() {
    if (!nameValue.trim() || nameValue.trim() === grupo.name) { setEditingName(false); return; }
    setSavingName(true);
    try {
      const res = await renameGrupo(grupo.id, nameValue);
      if (res.ok) { toast.success("Nombre actualizado"); router.refresh(); }
      else toast.error(res.error);
    } catch {
      toast.error("Error de conexión al guardar");
    } finally {
      setSavingName(false);
      setEditingName(false);
    }
  }

  async function handleSaveFondoComun() {
    setSavingFondoComun(true);
    try {
      const res = await updateGrupoFondoComun(grupo.id, {
        fondoComun: fondoComunEnabled,
        fondoComunTotal: fondoComunTotalValue ? Number(fondoComunTotalValue) : null,
      });
      if (res.ok) {
        toast.success("Fondo común actualizado");
        setShowFondoComun(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión al guardar");
    } finally {
      setSavingFondoComun(false);
    }
  }

  async function handleLeave() {
    setLeaving(true);
    try {
      const isCreator = grupo.created_by === currentUserId;
      const res = isCreator ? await deleteGrupo(grupo.id) : await leaveGrupo(grupo.id);
      if (res.ok) {
        toast.success(isCreator ? "Grupo eliminado" : "Has abandonado el grupo");
        onBack();
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Error de conexión");
    } finally {
      setLeaving(false);
    }
  }

  return (
    <div className="space-y-6 pt-3 lg:pt-0">
      {/* Cabecera */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card hover:bg-muted"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        {editingName ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              autoFocus
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleSaveName(); if (e.key === "Escape") setEditingName(false); }}
              className="min-w-0 flex-1 rounded-xl border border-primary/50 bg-card px-3 py-1.5 text-xl font-extrabold outline-none"
            />
            <button onClick={handleSaveName} disabled={savingName} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-white disabled:opacity-60">
              <Check className="h-4 w-4" />
            </button>
            <button onClick={() => { setEditingName(false); setNameValue(grupo.name); }} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border hover:bg-muted">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <h1 className="min-w-0 flex-1 truncate text-2xl font-extrabold tracking-tight text-foreground">
            {grupo.name}
          </h1>
        )}
        <div ref={menuRef} className="relative">
          <button
            onClick={() => setShowMenu((v) => !v)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card hover:bg-muted"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {showMenu && (
            <div className="absolute right-0 top-11 z-50 w-48 rounded-2xl border border-border bg-card py-1 shadow-xl">
              {grupo.created_by === currentUserId && (
                <button
                  onClick={() => { setShowMenu(false); setNameValue(grupo.name); setEditingName(true); }}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"
                >
                  <Pencil className="h-4 w-4" />
                  Editar nombre
                </button>
              )}
              {grupo.created_by === currentUserId && (
                <button
                  onClick={() => {
                    setShowMenu(false);
                    setFondoComunEnabled(grupo.fondo_comun);
                    setFondoComunTotalValue(grupo.fondo_comun_total ? String(grupo.fondo_comun_total) : "");
                    setShowFondoComun(true);
                  }}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"
                >
                  <Wallet className="h-4 w-4" />
                  Fondo común
                </button>
              )}
              <button
                onClick={() => { setShowMenu(false); setShowLeaveConfirm(true); }}
                className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-red-500 hover:bg-muted"
              >
                <LogOut className="h-4 w-4" />
                {grupo.created_by === currentUserId ? "Eliminar grupo" : "Abandonar grupo"}
              </button>
            </div>
          )}
        </div>
      </div>

      <GrupoBody grupo={grupo} currentUserId={currentUserId} aiTrial={aiTrial} />

      {/* Modal fondo común */}
      <Dialog open={showFondoComun} onOpenChange={setShowFondoComun}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Fondo común</DialogTitle>
            <DialogDescription className="sr-only">
              Activa el fondo común y, si lo conoces, su importe total
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl bg-muted/50 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Activar fondo común</p>
                <p className="text-xs text-muted-foreground">Los gastos nuevos vendrán premarcados como &quot;del fondo&quot;</p>
              </div>
              <Switch checked={fondoComunEnabled} onCheckedChange={setFondoComunEnabled} className="shrink-0" />
            </div>
            {fondoComunEnabled && (
              <div>
                <label htmlFor="fondo-total" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Importe total del fondo (opcional)
                </label>
                <input
                  id="fondo-total"
                  type="number"
                  step="0.01"
                  value={fondoComunTotalValue}
                  onChange={(e) => setFondoComunTotalValue(e.target.value)}
                  placeholder="Ej. 500"
                  className="mt-1.5 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Si lo indicas, se mostrará el % gastado del fondo. Puedes dejarlo en blanco y añadirlo más adelante.
                </p>
              </div>
            )}
            <button
              onClick={handleSaveFondoComun}
              disabled={savingFondoComun}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              <Check className="h-4 w-4" /> Guardar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal confirmar abandonar/eliminar grupo */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-xl">
            <h4 className="text-base font-bold text-foreground">
              {grupo.created_by === currentUserId ? "¿Eliminar el grupo?" : "¿Abandonar el grupo?"}
            </h4>
            <p className="mt-1.5 text-sm text-muted-foreground">Esta acción no se puede deshacer.</p>
            <div className="mt-5 flex gap-3">
              <button
                onClick={() => setShowLeaveConfirm(false)}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                onClick={handleLeave}
                disabled={leaving}
                className="flex-1 rounded-xl bg-red-500 py-2.5 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-60"
              >
                {leaving ? "..." : grupo.created_by === currentUserId ? "Eliminar" : "Abandonar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Vista lista de grupos ────────────────────────────────────────────────────

export function JuntosView({ data, currentUserId, aiTrial }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Permite abrir un grupo directamente por URL (p.ej. desde el resumen
  // vinculado en la pestaña Saldos de Vacaciones): /dashboard/juntos?grupo=<id>
  const [selectedGrupoId, setSelectedGrupoId] = React.useState<string | null>(() => searchParams.get("grupo"));
  const [showCreate, setShowCreate] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newFondoComun, setNewFondoComun] = React.useState(false);
  const [newFondoComunTotal, setNewFondoComunTotal] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [respondingId, setRespondingId] = React.useState<string | null>(null);

  const selectedGrupo = data.grupos.find((g) => g.id === selectedGrupoId) ?? null;

  function resetCreateForm() {
    setNewName("");
    setNewFondoComun(false);
    setNewFondoComunTotal("");
  }

  async function handleCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    const res = await createGrupo(newName.trim(), {
      fondoComun: newFondoComun,
      fondoComunTotal: newFondoComunTotal ? Number(newFondoComunTotal) : null,
    });
    setCreating(false);
    if (res.ok) {
      toast.success("Grupo creado");
      resetCreateForm();
      setShowCreate(false);
      router.refresh();
      if ("id" in res && res.id) setSelectedGrupoId(res.id);
    } else if (res.upgradeRequired) {
      upgradeToast(res.error, router);
    } else {
      toast.error(res.error);
    }
  }

  async function handleRespond(grupoId: string, accept: boolean) {
    setRespondingId(grupoId);
    const res = await respondToGrupoInvite(grupoId, accept);
    setRespondingId(null);
    if (res.ok) {
      toast.success(accept ? "Te has unido al grupo" : "Invitación rechazada");
      router.refresh();
      if (accept) setSelectedGrupoId(grupoId);
    } else {
      toast.error(res.error);
    }
  }

  if (selectedGrupo) {
    return (
      <GrupoDetail
        grupo={selectedGrupo}
        currentUserId={currentUserId}
        aiTrial={aiTrial}
        onBack={() => setSelectedGrupoId(null)}
      />
    );
  }

  const myNetTotal = data.grupos.reduce((acc, g) => {
    return acc + g.balances.reduce((a, b) => a + b.net, 0);
  }, 0);

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex items-center justify-between">
        <div>
          {data.grupos.length > 0 && (
            <p
              className={`text-sm font-medium ${Math.abs(myNetTotal) < 0.01 ? "text-muted-foreground" : ""}`}
              style={Math.abs(myNetTotal) < 0.01 ? undefined : { color: balanceColor(myNetTotal) }}
            >
              {Math.abs(myNetTotal) < 0.01
                ? "Todo saldado"
                : myNetTotal > 0
                  ? `Te deben ${formatEUR(myNetTotal)} en total`
                  : `Debes ${formatEUR(Math.abs(myNetTotal))} en total`}
            </p>
          )}
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          Nuevo grupo
        </button>
      </div>

      {/* Modal crear grupo */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-xl">
            <h4 className="text-base font-bold text-foreground">Nuevo grupo</h4>
            <input
              autoFocus
              placeholder="Nombre del grupo"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }}
              className="mt-4 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary/50"
            />

            <div className="mt-4 flex items-center justify-between rounded-xl bg-muted/50 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Es un fondo común</p>
                <p className="text-xs text-muted-foreground">Los gastos vendrán premarcados como &quot;del fondo&quot;</p>
              </div>
              <Switch checked={newFondoComun} onCheckedChange={setNewFondoComun} className="shrink-0" />
            </div>
            {newFondoComun && (
              <input
                type="number"
                step="0.01"
                placeholder="Importe total del fondo (opcional)"
                value={newFondoComunTotal}
                onChange={(e) => setNewFondoComunTotal(e.target.value)}
                className="mt-3 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary/50"
              />
            )}

            <div className="mt-5 flex gap-3">
              <button
                onClick={() => { setShowCreate(false); resetCreateForm(); }}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                onClick={handleCreate}
                disabled={creating || !newName.trim()}
                className="flex-1 rounded-xl bg-primary py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {creating ? "Creando..." : "Crear"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Invitaciones pendientes */}
      {data.pendingInvites.length > 0 && (
        <section className="rounded-3xl border border-primary/30 bg-primary/5 p-6 shadow-sm">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Invitaciones pendientes
          </h2>
          <ul className="space-y-3">
            {data.pendingInvites.map((inv) => (
              <li key={inv.grupo_id} className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/15">
                  <Users className="h-5 w-5 text-primary" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{inv.grupo_name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    Invitado por {inv.invited_by_name ?? inv.invited_by_email ?? "alguien"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    onClick={() => handleRespond(inv.grupo_id, true)}
                    disabled={respondingId === inv.grupo_id}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-white hover:bg-primary/90 disabled:opacity-60"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => handleRespond(inv.grupo_id, false)}
                    disabled={respondingId === inv.grupo_id}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-border hover:bg-muted disabled:opacity-60"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Lista de grupos */}
      {data.grupos.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-3xl border border-border/60 bg-card py-16 text-center shadow-sm">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
            <Users className="h-8 w-8 text-primary" />
          </div>
          <div>
            <p className="font-semibold text-foreground">Sin grupos todavía</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Crea un grupo para empezar a repartir gastos
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.grupos.map((g) => {
            const myNet = g.balances.reduce((a, b) => a + b.net, 0);
            const memberCount = g.members.filter((m) => m.status === "accepted").length;
            return (
              <button
                key={g.id}
                onClick={() => setSelectedGrupoId(g.id)}
                className="flex items-center gap-4 rounded-3xl border border-border/60 bg-card p-5 shadow-sm transition-shadow hover:shadow-md text-left"
              >
                <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10">
                  <Users className="h-6 w-6 text-primary" />
                  {g.linkedVacationName && (
                    <span
                      className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-card"
                      style={{ backgroundColor: PALETTE.peach, color: "#C47C45" }}
                      title={`Vinculado al viaje: ${g.linkedVacationName}`}
                    >
                      <Palmtree className="h-3 w-3" />
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-foreground">{g.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {memberCount} {memberCount === 1 ? "miembro" : "miembros"}
                    {g.linkedVacationName && ` · Viaje: ${g.linkedVacationName}`}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  {Math.abs(myNet) < 0.01 ? (
                    <span className="text-sm font-medium text-muted-foreground">En paz</span>
                  ) : (
                    <>
                      <p className="text-sm font-bold" style={{ color: balanceColor(myNet) }}>
                        {myNet > 0 ? "+" : ""}{formatEUR(myNet)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {myNet > 0 ? "te deben" : "debes"}
                      </p>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
