"use client";

import React, { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import { useWebcam } from "@/hooks/useWebcam";
import { useFaceLandmarker } from "@/hooks/useFaceLandmarker";
import { useDetection } from "@/hooks/useDetection";
import { useAlarm } from "@/hooks/useAlarm";
import { useSessionLogger } from "@/hooks/useSessionLogger";
import { WebcamView } from "@/components/WebcamView";
import { StatusIndicator } from "@/components/StatusIndicator";
import { ControlPanel } from "@/components/ControlPanel";
import { EventLog } from "@/components/EventLog";
import { AlertOverlay } from "@/components/AlertOverlay";
import { MetricsDisplay } from "@/components/MetricsDisplay";
import { SessionPicker } from "@/components/SessionPicker";
import { DEFAULT_THRESHOLDS } from "@/lib/types";
import type { ThresholdSettings } from "@/lib/types";

export default function Home() {
  const { videoRef, isStreaming, error: camError, startCamera, stopCamera } = useWebcam();
  const { landmarkerRef, isLoading: modelLoading, isReady: modelReady, error: modelError, initialize } = useFaceLandmarker();
  const { metrics, events, isRunning, start, stop, clearEvents, updateThresholds } = useDetection();
  const { isMuted, toggleMute, updateStatus, stopAlarm, unlockAudio } = useAlarm();

  const [thresholds, setThresholds] = useState<ThresholdSettings>(DEFAULT_THRESHOLDS);

  // ── MySQL logging ──
  const { dbStatus, alertNotice, clearAlertNotice, startSession, logEvent, endSession, queueStats } =
    useSessionLogger();
  const [driverId, setDriverId] = useState<number | null>(null);
  const [vehicleId, setVehicleId] = useState<number | null>(null);
  const [alertEmail, setAlertEmail] = useState<string | null>(null);

  // Save every new drowsy / yawning event to the database
  useEffect(() => {
    events.forEach((ev) => {
      logEvent(ev, isMuted);
    });
  }, [events, isMuted, logEvent]);

  // Sync alarm with detection status
  useEffect(() => {
    updateStatus(metrics.status);
  }, [metrics.status, updateStatus]);

  // Handle threshold changes
  const handleThresholdChange = useCallback(
    (t: ThresholdSettings) => {
      setThresholds(t);
      updateThresholds(t);
    },
    [updateThresholds]
  );

  // Picking a driver loads the thresholds that driver used last time
  const [thresholdNote, setThresholdNote] = useState<string | null>(null);
  const handleDriverChange = useCallback(
    async (id: number | null) => {
      setDriverId(id);
      setThresholdNote(null);
      if (id === null) return;
      try {
        const res = await fetch(`/api/drivers/${id}/thresholds`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.thresholds) {
          handleThresholdChange(data.thresholds as ThresholdSettings);
          setThresholdNote("Loaded this driver's last thresholds.");
        } else {
          handleThresholdChange(DEFAULT_THRESHOLDS);
          setThresholdNote("New driver, using default thresholds.");
        }
      } catch {
        /* database offline: keep the current sliders */
      }
    },
    [handleThresholdChange]
  );

  // Toggle monitoring on/off
  const toggleMonitoring = useCallback(async () => {
    if (isRunning) {
      stop();
      stopCamera();
      stopAlarm();
      endSession();
      return;
    }

    // Unlock Web Audio on user tap (required on iOS Safari / mobile Chrome)
    unlockAudio();
    // Start camera first
    await startCamera();
    // Initialize model if not ready
    if (!landmarkerRef.current) {
      await initialize();
    }

    // Wait a tick for refs to settle
    requestAnimationFrame(() => {
      if (videoRef.current && landmarkerRef.current) {
        start(videoRef.current, landmarkerRef.current, thresholds);
        if (driverId !== null) startSession(driverId, vehicleId, thresholds, alertEmail);
      }
    });
  }, [
    isRunning,
    stop,
    stopCamera,
    stopAlarm,
    unlockAudio,
    startCamera,
    landmarkerRef,
    initialize,
    videoRef,
    start,
    thresholds,
    driverId,
    vehicleId,
    alertEmail,
    startSession,
    endSession,
  ]);

  const error = camError || modelError;

  return (
    <>
      {/* Full-screen alert overlay */}
      <AlertOverlay status={metrics.status} />

      <div className="flex flex-1 flex-col">
        {/* ── Header ── */}
        <header className="border-b border-white/5 bg-white/[0.02] px-6 py-4 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-lg shadow-lg shadow-emerald-500/20">
                🧠
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-white">
                  Driver Alert AI
                </h1>
                <p className="text-xs text-white/40">
                  Real-time drowsiness detection
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
            <Link
              href="/history"
              className="text-xs font-medium text-white/50 hover:text-white/80"
            >
              History
            </Link>
            {/* Status pill in header */}
            <div
              className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-wider ${
                metrics.status === "awake"
                  ? "bg-emerald-500/15 text-emerald-400"
                  : metrics.status === "drowsy"
                  ? "bg-red-500/15 text-red-400 animate-pulse"
                  : "bg-amber-500/15 text-amber-400 animate-pulse"
              }`}
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  metrics.status === "awake"
                    ? "bg-emerald-400"
                    : metrics.status === "drowsy"
                    ? "bg-red-400"
                    : "bg-amber-400"
                }`}
              />
              {metrics.status}
            </div>
            </div>
          </div>
        </header>

        {/* ── Main Content ── */}
        <main className="flex-1 px-6 py-6">
          <div className="mx-auto max-w-7xl">
            {/* Error banner */}
            {error && (
              <div className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-3 text-sm text-red-300">
                ⚠️ {error}
              </div>
            )}

            {/* High-risk alert written by the database trigger */}
            {alertNotice && (
              <div
                role="alert"
                className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-500/40 bg-red-500/15 px-5 py-3 text-sm text-red-200"
              >
                <span>
                  High risk: {alertNotice.eventCount} drowsy or yawning events within{" "}
                  {alertNotice.windowMinutes} minute. Please take a break.{" "}
                  <span className="text-red-100/80">
                    {alertNotice.emailStatus === "pending" &&
                      `Sending an alert email to ${alertNotice.emailTo}...`}
                    {alertNotice.emailStatus === "sent" &&
                      `Alert email sent to ${alertNotice.emailTo}.`}
                    {alertNotice.emailStatus === "skipped" &&
                      "No email sent: this vehicle has no owner email."}
                    {alertNotice.emailStatus === "failed" &&
                      `Email failed: ${alertNotice.emailError ?? "unknown error"}`}
                  </span>
                </span>
                <button
                  onClick={clearAlertNotice}
                  className="rounded-lg border border-red-400/40 px-3 py-1 text-xs hover:bg-red-500/20"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
              {/* Left column: webcam + event log */}
              <div className="space-y-6">
                <WebcamView
                  videoRef={videoRef}
                  isAlert={metrics.status !== "awake"}
                  fps={metrics.fps}
                  faceDetected={metrics.faceDetected}
                />

                {/* Instruction card when not monitoring */}
                {!isRunning && !isStreaming && (
                  <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center backdrop-blur-xl">
                    <div className="mb-4 text-5xl">🚗</div>
                    <h2 className="mb-2 text-xl font-bold text-white">
                      Stay Safe on the Road
                    </h2>
                    <p className="mx-auto max-w-md text-sm text-white/50">
                      Click{" "}
                      <span className="font-semibold text-emerald-400">
                        Start Monitoring
                      </span>{" "}
                      to activate real-time drowsiness and yawning detection.
                      All processing happens locally in your browser — your
                      video never leaves your device.
                    </p>
                    <div className="mt-4 flex items-center justify-center gap-6 text-xs text-white/30">
                      <span>🔒 100% Private</span>
                      <span>⚡ Real-time AI</span>
                      <span>🔊 Audio Alerts</span>
                    </div>
                  </div>
                )}

                <EventLog events={events} onClear={clearEvents} />
              </div>

              {/* Right column: status + metrics + controls */}
              <div className="space-y-6">
                <StatusIndicator
                  status={metrics.status}
                  ear={metrics.ear}
                  mar={metrics.mar}
                />

                <MetricsDisplay metrics={metrics} />

                <SessionPicker
                  disabled={isRunning}
                  driverId={driverId}
                  vehicleId={vehicleId}
                  alertEmail={alertEmail}
                  dbStatus={dbStatus}
                  waiting={queueStats.waiting}
                  dropped={queueStats.dropped}
                  note={thresholdNote}
                  onDriverChange={handleDriverChange}
                  onVehicleChange={setVehicleId}
                  onAlertEmailChange={setAlertEmail}
                />

                <ControlPanel
                  isMonitoring={isRunning}
                  isModelLoading={modelLoading}
                  isModelReady={modelReady}
                  isMuted={isMuted}
                  thresholds={thresholds}
                  onToggleMonitoring={toggleMonitoring}
                  onToggleMute={toggleMute}
                  onThresholdChange={handleThresholdChange}
                />
              </div>
            </div>
          </div>
        </main>

        {/* ── Footer ── */}
        <footer className="border-t border-white/5 px-6 py-4 text-center text-xs text-white/25">
          Driver Alert AI — Video is processed locally in your browser and is
          never uploaded. Only alert events (type, EAR, MAR, time) are saved to
          MySQL when a driver is selected.
        </footer>
      </div>
    </>
  );
}
