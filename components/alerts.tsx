"use client";
import { useState, useEffect } from "react";

async function request(action: string, device?: PushSubscription) {
  const result = await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, device }),
  });
  if (!result.ok) throw Error("Unavailable");
  return result.status === 204 ? {} : result.json();
}

async function activeWorker() {
  // The global PWA registration may still be installing on first load.
  let timer: number | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error("Service worker unavailable")), 10000);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export function Alerts() {
  const [state, setState] = useState("loading");
  const [message, setMessage] = useState("");
  const [key, setKey] = useState("");
  useEffect(() => {
    if (!("serviceWorker" in navigator && "Notification" in window && "PushManager" in window)) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }
    async function load() {
      const [{ key }, reg] = await Promise.all([request("key"), activeWorker()]);
      setKey(key);
      const existing = await reg.pushManager.getSubscription();
      setState(existing && (await request("check", existing)).enabled ? "enabled" : "off");
    }
    load().catch(() => setState("error"));
  }, []);
  async function toggle() {
    const wasOn = state === "enabled";
    setMessage("");
    setState("loading");
    try {
      if (!wasOn && (await Notification.requestPermission()) !== "granted") {
        setState(Notification.permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await activeWorker();
      const current = await reg.pushManager.getSubscription();
      if (wasOn) {
        if (current) {
          await request("disable", current);
          await current.unsubscribe();
        }
        setState("off");
      } else {
        const device =
          current || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
        try {
          await request("enable", device);
        } catch (error) {
          if (!current) await device.unsubscribe();
          throw error;
        }
        setState("enabled");
      }
    } catch {
      setMessage("Couldn’t update notifications. Check your connection and try again.");
      setState(wasOn ? "enabled" : "off");
    }
  }
  return (
    <aside className="releaseAlerts">
      <div>
        <strong>Daily newsletter alert</strong>
        <p role="status">
          {message ||
            (state === "unsupported"
              ? "On iPhone, add LotterySoup to your Home Screen and open it there. Other devices need a browser with Web Push."
              : state === "denied"
                ? "Allow notifications in your browser settings to turn alerts on."
                : state === "enabled"
                  ? "Notifications are on for this device."
                  : state === "error"
                    ? "Couldn’t check notifications. Refresh to retry."
                    : "Get one alert on this device when the first issue of the day is published.")}
        </p>
      </div>
      {["off", "enabled", "loading"].includes(state) && (
        <button type="button" className="button button-small" onClick={toggle} disabled={state === "loading"}>
          {state === "loading" ? "Checking…" : state === "enabled" ? "Turn off alerts" : "Enable alerts"}
        </button>
      )}
    </aside>
  );
}
