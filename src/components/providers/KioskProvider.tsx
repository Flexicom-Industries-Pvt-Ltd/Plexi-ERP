"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { usePathname } from "next/navigation";

interface KioskContextValue {
  isKiosk: boolean;
  enterKiosk: () => void;
  exitKiosk: () => void;
}

const KioskContext = createContext<KioskContextValue>({
  isKiosk: false,
  enterKiosk: () => {},
  exitKiosk: () => {},
});

export function KioskProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [isKiosk, setIsKiosk] = useState(false);

  // Sync after mount so SSR and initial hydration markup stay identical
  useEffect(() => {
    if (pathname !== "/dashboard") {
      setIsKiosk(false);
      return;
    }
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      setIsKiosk(params.get("kiosk") === "1");
    }
  }, [pathname]);

  const enterKiosk = useCallback(() => {
    setIsKiosk(true);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/dashboard?kiosk=1");
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const exitKiosk = useCallback(() => {
    setIsKiosk(false);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/dashboard");
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    if (!isKiosk) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        exitKiosk();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isKiosk, exitKiosk]);

  return (
    <KioskContext.Provider value={{ isKiosk, enterKiosk, exitKiosk }}>
      {children}
    </KioskContext.Provider>
  );
}

export function useKiosk() {
  return useContext(KioskContext);
}
