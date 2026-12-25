import { useCallback, useEffect, useRef, useState } from "react";

const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

export function useAppUpdate() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [currentBuildId, setCurrentBuildId] = useState<string>("");
  const [latestBuildId, setLatestBuildId] = useState<string>("");
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);

  const initialBuildRef = useRef<string | null>(null);
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const reloadingRef = useRef(false);

  const fetchServerBuildId = useCallback(async (): Promise<string | null> => {
    try {
      const res = await fetch("/api/v1/health", {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      if (!res.ok) return null;
      const data = await res.json();
      return String(data?.build_id || data?.version || "");
    } catch {
      return null;
    }
  }, []);

  const checkForUpdate = useCallback(
    async (silent = false): Promise<"update" | "up-to-date" | "error"> => {
      if (!silent) {
        setChecking(true);
        setCheckFeedback(null);
      }
      try {
        let foundUpdate = false;

        // 1. Trigger Service Worker update check (ignores HTTP cache via updateViaCache: "none")
        const reg = swRegRef.current;
        if (reg) {
          try {
            await reg.update();
            if (reg.waiting) {
              foundUpdate = true;
            }
          } catch {
            // ignore transient SW update error
          }
        }

        // 2. Compare server build_id from /api/v1/health (works reliably on iOS Safari PWA too!)
        const serverBuild = await fetchServerBuildId();
        if (serverBuild) {
          if (!initialBuildRef.current) {
            initialBuildRef.current = serverBuild;
            setCurrentBuildId(serverBuild);
          } else if (serverBuild !== initialBuildRef.current) {
            setLatestBuildId(serverBuild);
            foundUpdate = true;
          }
        }

        if (foundUpdate) {
          setUpdateAvailable(true);
          setDismissed(false);
          if (!silent) setCheckFeedback("Nouvelle version disponible");
          return "update";
        }
        if (!silent) {
          setCheckFeedback("À jour");
          window.setTimeout(() => setCheckFeedback(null), 3500);
        }
        return "up-to-date";
      } catch {
        if (!silent) {
          setCheckFeedback("Vérification impossible");
          window.setTimeout(() => setCheckFeedback(null), 3500);
        }
        return "error";
      } finally {
        if (!silent) setChecking(false);
      }
    },
    [fetchServerBuildId]
  );

  useEffect(() => {
    let active = true;

    // Seed initial build_id right away
    fetchServerBuildId().then((bid) => {
      if (active && bid && !initialBuildRef.current) {
        initialBuildRef.current = bid;
        setCurrentBuildId(bid);
      }
    });

    const onControllerChange = () => {
      if (!reloadingRef.current) {
        reloadingRef.current = true;
        window.location.reload();
      }
    };

    // Register Service Worker with updateViaCache: "none" and watch for waiting updates
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => {
          if (!active) return;
          swRegRef.current = reg;
          if (reg.waiting) {
            setUpdateAvailable(true);
            setDismissed(false);
          }
          reg.addEventListener("updatefound", () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                setUpdateAvailable(true);
                setDismissed(false);
              }
            });
          });
        })
        .catch(() => {
          // SW unavailable (e.g. untrusted self-signed cert) — build_id check still works!
        });
    }

    // Periodic & resume checks (important when reopening a smartphone PWA)
    const intervalId = window.setInterval(() => {
      checkForUpdate(true);
    }, CHECK_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        checkForUpdate(true);
      }
    };
    const onOnline = () => {
      checkForUpdate(true);
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, [fetchServerBuildId, checkForUpdate]);

  const applyUpdate = useCallback(async () => {
    setApplying(true);
    try {
      // Clear cached shell assets so the browser fetches fresh bundles (especially on iOS Safari)
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      const waiting = swRegRef.current?.waiting;
      if (waiting) {
        waiting.postMessage({ type: "SKIP_WAITING" });
        // Fallback reload in case controllerchange doesn't fire within 900ms
        window.setTimeout(() => {
          if (!reloadingRef.current) {
            reloadingRef.current = true;
            window.location.reload();
          }
        }, 900);
        return;
      }
    } catch {
      // ignore and force reload
    }
    if (!reloadingRef.current) {
      reloadingRef.current = true;
      window.location.reload();
    }
  }, []);

  return {
    updateAvailable: updateAvailable && !dismissed,
    currentBuildId,
    latestBuildId,
    checking,
    applying,
    checkFeedback,
    checkForUpdate,
    applyUpdate,
    dismissUpdate: () => setDismissed(true),
  };
}
