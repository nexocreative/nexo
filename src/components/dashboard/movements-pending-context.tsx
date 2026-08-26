"use client";

import * as React from "react";

interface MovementsPendingValue {
  isPending: boolean;
  startTransition: React.TransitionStartFunction;
}

const MovementsPendingContext = React.createContext<MovementsPendingValue | null>(null);

// Comparte el useTransition entre los filtros y la lista de movimientos:
// los filtros disparan la navegación y la lista muestra el loading centrado
// mientras se recarga (loading.tsx de la ruta no se dispara en cambios de
// solo searchParams).
export function MovementsPendingProvider({ children }: { children: React.ReactNode }) {
  const [isPending, startTransition] = React.useTransition();
  return (
    <MovementsPendingContext.Provider value={{ isPending, startTransition }}>
      {children}
    </MovementsPendingContext.Provider>
  );
}

export function useMovementsPending(): MovementsPendingValue {
  const ctx = React.useContext(MovementsPendingContext);
  if (!ctx) throw new Error("useMovementsPending debe usarse dentro de MovementsPendingProvider");
  return ctx;
}
