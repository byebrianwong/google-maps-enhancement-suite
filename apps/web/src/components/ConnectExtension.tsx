"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { connectExtension } from "@/lib/actions";

// The hand-over to the extension. After you press Connect, the token goes
// into a hidden element with id "mes-connect". The extension, which opened
// this tab, reads it and then sets data-received on the element, so the
// page can say it worked.
export function ConnectExtension({ state }: { state: string }) {
  const [pending, startTransition] = useTransition();
  const [handOver, setHandOver] = useState<{ token: string; state: string } | null>(null);
  const [received, setReceived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // False in the server's HTML and true once React runs in the browser. The
  // button stays disabled until then, so an early click isn't lost.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  useEffect(() => {
    if (!handOver || received) return;
    const timer = setInterval(() => {
      if (document.getElementById("mes-connect")?.dataset.received) setReceived(true);
    }, 300);
    return () => clearInterval(timer);
  }, [handOver, received]);

  if (received) {
    return (
      <p className="text-sm text-ink-2" role="status">
        <b>Connected.</b> The extension can now reach Maps Enhancement Suite. You can close this tab.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2">
        This gives the extension in this browser access to your places. You can disconnect it later in Settings.
      </p>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {handOver ? (
        <p className="text-sm text-ink-2" role="status">
          Handing over to the extension… If nothing happens, close this tab and press Connect in the extension again.
        </p>
      ) : (
        <button
          className="btn btn-primary w-full"
          disabled={pending || !hydrated}
          onClick={() =>
            startTransition(async () => {
              try {
                setHandOver(await connectExtension(state));
              } catch (err) {
                setError((err as Error).message);
              }
            })
          }
        >
          Connect
        </button>
      )}
      {handOver && <output id="mes-connect" hidden data-state={handOver.state} data-token={handOver.token} />}
    </div>
  );
}
