"use client";

import { useRef, useState, useCallback, useEffect } from "react";
import type { DetectionEvent, ThresholdSettings } from "@/lib/types";
import { BoundedEventQueue, PermanentSendError, type QueueStats } from "@/lib/eventQueue";

export type DbStatus = "idle" | "saving" | "offline";

/** Set when the database trigger logged a high-risk alert. */
export interface AlertNotice {
  alertId: number;
  eventCount: number;
  windowMinutes: number;
  /** owner email of the vehicle, null if none is set */
  emailTo: string | null;
  emailStatus: "pending" | "sent" | "failed" | "skipped";
  emailError?: string | null;
}

/** One event waiting in the queue. It keeps its own session id and detection time. */
interface QueuedEvent {
  sessionId: number;
  ev: DetectionEvent;
  muted: boolean;
  alertEmail?: string | null;
}

const EMPTY_STATS: QueueStats = { waiting: 0, sent: 0, retries: 0, dropped: 0, rejected: 0, online: true };

/**
 * Saves a monitoring run to MySQL through the /api routes.
 *
 * Events go through a bounded producer-consumer queue (src/lib/eventQueue.ts):
 * the detector only adds events, and one consumer sends them in order.
 * If the database is down, events wait in the queue and are retried, so a
 * short outage no longer loses them. Each event sends its age (how long ago it
 * was detected), so the database stores the real detection time even when the
 * event is sent late.
 */
export function useSessionLogger() {
  const sessionIdRef = useRef<number | null>(null);
  const alertEmailRef = useRef<string | null>(null);
  const loggedRef = useRef<Set<string>>(new Set());
  const [dbStatus, setDbStatus] = useState<DbStatus>("idle");
  const [alertNotice, setAlertNotice] = useState<AlertNotice | null>(null);
  const [queueStats, setQueueStats] = useState<QueueStats>(EMPTY_STATS);
  const queueRef = useRef<BoundedEventQueue<QueuedEvent> | null>(null);

  /** The email is sent in the background: ask the server for the result a few times. */
  const watchEmail = useCallback(async (alertId: number) => {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const res = await fetch(`/api/alerts/${alertId}`);
        if (!res.ok) continue;
        const st = await res.json();
        if (st.emailStatus !== "pending") {
          setAlertNotice((n) =>
            n && n.alertId === alertId
              ? { ...n, emailStatus: st.emailStatus, emailTo: st.emailTo, emailError: st.emailError }
              : n
          );
          return;
        }
      } catch {
        /* try again */
      }
    }
  }, []);

  /** Creates the queue the first time an event arrives (not during render). */
  const getQueue = useCallback((): BoundedEventQueue<QueuedEvent> => {
    if (queueRef.current) return queueRef.current;
    queueRef.current = new BoundedEventQueue<QueuedEvent>(
      async ({ sessionId, ev, muted, alertEmail }) => {
        const res = await fetch("/api/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId,
            type: ev.type,
            ear: ev.ear,
            mar: ev.mar,
            alarmMuted: muted,
            ageMs: Math.max(0, Date.now() - ev.timestamp),
            alertEmail,
          }),
        });
        if (res.status >= 400 && res.status < 500) {
          throw new PermanentSendError(String(res.status)); // bad data or closed session
        }
        if (!res.ok) throw new Error(String(res.status)); // server or database down: retry
        const data = await res.json();
        if (data.alert) {
          setAlertNotice(data.alert);
          if (data.alert.emailStatus === "pending") void watchEmail(data.alert.alertId);
        }
      },
      {
        capacity: 50,
        onChange: (s) => {
          setQueueStats(s);
          if (sessionIdRef.current !== null || s.waiting > 0) {
            setDbStatus(s.online ? "saving" : "offline");
          }
        },
      }
    );
    return queueRef.current;
  }, [watchEmail]);

  useEffect(() => () => queueRef.current?.stop(), []);

  const startSession = useCallback(
    async (
      driverId: number,
      vehicleId: number | null,
      thresholds: ThresholdSettings,
      alertEmail?: string | null
    ) => {
      try {
        alertEmailRef.current = alertEmail ?? null;
        const res = await fetch("/api/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ driverId, vehicleId, thresholds, alertEmail }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        sessionIdRef.current = data.sessionId;
        loggedRef.current = new Set();
        setAlertNotice(null);
        setDbStatus("saving");
      } catch {
        sessionIdRef.current = null;
        setDbStatus("offline");
      }
    },
    []
  );

  /** Producer: called by the detector. Returns at once, sending happens in the queue. */
  const logEvent = useCallback((ev: DetectionEvent, muted: boolean) => {
    const sessionId = sessionIdRef.current;
    if (sessionId === null || loggedRef.current.has(ev.id)) return;
    loggedRef.current.add(ev.id);
    getQueue().push({ sessionId, ev, muted, alertEmail: alertEmailRef.current });
  }, [getQueue]);

  const clearAlertNotice = useCallback(() => setAlertNotice(null), []);

  const endSession = useCallback(async () => {
    const sessionId = sessionIdRef.current;
    sessionIdRef.current = null;
    if (sessionId === null) return;
    // give waiting events up to 3 s to reach the database before closing the session
    await queueRef.current?.flush(3000);
    try {
      await fetch(`/api/sessions/${sessionId}`, { method: "PATCH" });
    } catch {
      /* ignore: the next Start closes any stale open session */
    }
    if ((queueRef.current?.getStats().waiting ?? 0) === 0) setDbStatus("idle");
  }, []);

  return { dbStatus, alertNotice, clearAlertNotice, startSession, logEvent, endSession, queueStats };
}
