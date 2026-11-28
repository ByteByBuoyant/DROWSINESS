"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  type User,
} from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";

interface Driver {
  id: number;
  name: string;
}
interface Vehicle {
  id: number;
  regNo: string;
  model: string;
  ownerEmail?: string | null;
}

interface SessionPickerProps {
  disabled: boolean;
  driverId: number | null;
  vehicleId: number | null;
  alertEmail: string | null;
  dbStatus: "idle" | "saving" | "offline";
  /** Small hint under the driver list, e.g. thresholds were loaded */
  note?: string | null;
  /** events waiting in the browser queue (producer-consumer buffer) */
  waiting?: number;
  /** events dropped because the queue was full */
  dropped?: number;
  onDriverChange: (id: number | null) => void;
  onVehicleChange: (id: number | null) => void;
  onAlertEmailChange: (email: string | null) => void;
}

/** Lets the user choose which driver and vehicle the session is saved under. */
export function SessionPicker({
  disabled,
  driverId,
  vehicleId,
  alertEmail,
  dbStatus,
  note,
  waiting = 0,
  dropped = 0,
  onDriverChange,
  onVehicleChange,
  onAlertEmailChange,
}: SessionPickerProps) {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [manualEmail, setManualEmail] = useState("");
  const manualEmailRef = useRef("");
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    getRedirectResult(auth).catch(() => {});
    const unsub = onAuthStateChanged(auth, (u) => {
      setGoogleUser(u);
      if (u?.email) {
        onAlertEmailChange(u.email);
      } else {
        onAlertEmailChange(manualEmailRef.current.trim() || null);
      }
    });
    return () => unsub();
  }, [onAlertEmailChange]);

  useEffect(() => {
    Promise.all([
      fetch("/api/drivers").then((r) => (r.ok ? r.json() : Promise.reject())),
      fetch("/api/vehicles").then((r) => (r.ok ? r.json() : Promise.reject())),
    ])
      .then(([d, v]) => {
        setDrivers(d);
        setVehicles(v);
        if (d.length > 0 && driverId === null) {
          onDriverChange(d[0].id);
        }
        if (v.length > 0 && vehicleId === null) {
          onVehicleChange(v[0].id);
        }
      })
      .catch(() => setLoadFailed(true));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogleLogin = async () => {
    setAuthError(null);
    try {
      const res = await signInWithPopup(auth, googleProvider);
      if (res.user?.displayName && drivers.length > 0) {
        const first = res.user.displayName.toLowerCase();
        const match = drivers.find((d) => first.includes(d.name.toLowerCase()));
        if (match) onDriverChange(match.id);
      }
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "auth/popup-blocked") {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      setAuthError(
        code === "auth/unauthorized-domain"
          ? "Google popup not authorized on this domain yet — enter alert email below or use vehicle default."
          : (e as Error).message || "Google sign-in failed"
      );
    }
  };

  const handleGoogleLogout = async () => {
    await signOut(auth);
    onAlertEmailChange(manualEmail.trim() || null);
  };

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId) ?? null;

  const selectClass =
    "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/80 disabled:opacity-40";

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur-xl">
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-widest text-white/50">
        Save to Database
      </h2>

      {loadFailed ? (
        <p className="text-xs text-amber-400/80">
          Database not connected. Detection still works, but nothing is saved.
        </p>
      ) : (
        <div className="space-y-3">
          {/* Google Verification for Alert Email */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="mb-1.5 text-xs font-medium text-white/60">
              Verified Alert Email (Google Auth)
            </div>
            {googleUser ? (
              <div className="flex items-center justify-between gap-2">
                <div className="truncate text-xs text-emerald-400">
                  ✓ {alertEmail || googleUser.email}
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleGoogleLogout}
                  className="shrink-0 rounded-md border border-white/10 px-2 py-1 text-[11px] text-white/60 hover:bg-white/10 disabled:opacity-40"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleGoogleLogin}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-gray-900 shadow hover:bg-gray-100 disabled:opacity-40"
                >
                  <span>G</span> Sign in with Google for Email Alerts
                </button>
                <input
                  type="email"
                  disabled={disabled}
                  value={manualEmail}
                  onChange={(e) => {
                    const val = e.target.value;
                    manualEmailRef.current = val;
                    setManualEmail(val);
                    onAlertEmailChange(val.trim() || null);
                  }}
                  placeholder={
                    selectedVehicle?.ownerEmail
                      ? `Or enter email (default: ${selectedVehicle.ownerEmail})`
                      : "Or enter recipient email directly"
                  }
                  className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/80 placeholder:text-white/30 disabled:opacity-40"
                />
                <p className="text-[11px] text-white/40">
                  {manualEmail.trim()
                    ? `Alerts will be sent to ${manualEmail.trim()}.`
                    : selectedVehicle?.ownerEmail
                    ? `Default alert recipient: ${selectedVehicle.ownerEmail}`
                    : "Sign in or enter an email to receive high-risk alerts on any device."}
                </p>
              </div>
            )}
            {authError && (
              <p className="mt-1 text-[11px] text-red-400">{authError}</p>
            )}
          </div>

          <label className="block text-xs text-white/50">
            Driver
            <select
              id="driver-select"
              className={selectClass}
              disabled={disabled}
              value={driverId ?? ""}
              onChange={(e) =>
                onDriverChange(e.target.value ? Number(e.target.value) : null)
              }
            >
              <option value="">Do not save this session</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-white/50">
            Vehicle
            <select
              id="vehicle-select"
              className={selectClass}
              disabled={disabled || driverId === null}
              value={vehicleId ?? ""}
              onChange={(e) =>
                onVehicleChange(e.target.value ? Number(e.target.value) : null)
              }
            >
              <option value="">No vehicle</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.regNo} ({v.model})
                </option>
              ))}
            </select>
          </label>
          {note && <p className="text-xs text-white/40">{note}</p>}
          {dbStatus === "saving" && (
            <p className="text-xs text-emerald-400">Saving events to MySQL</p>
          )}
          {dbStatus === "offline" && (
            <p className="text-xs text-amber-400">
              {waiting > 0
                ? `Database not reachable. ${waiting} event${waiting === 1 ? "" : "s"} waiting in the queue, retrying automatically.`
                : "Could not reach the database. Events from this run are not saved."}
            </p>
          )}
          {dbStatus === "saving" && waiting > 0 && (
            <p className="text-xs text-white/40">{waiting} event{waiting === 1 ? "" : "s"} in the send queue</p>
          )}
          {dropped > 0 && (
            <p className="text-xs text-red-400">{dropped} event{dropped === 1 ? "" : "s"} dropped because the queue was full</p>
          )}
        </div>
      )}
    </div>
  );
}
