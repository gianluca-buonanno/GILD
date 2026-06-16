"use client";

import { useEffect, useRef } from "react";

import { API_BASE } from "@/lib/api";

type Notif = { id: string; title: string; body: string };

/** Polls for new notifications (reminders, scheduled-task results) and shows browser toasts. */
export function NotificationsWatcher() {
  const seen = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    let stopped = false;

    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/kernel/notifications`);
        if (!res.ok) return;
        const items: Notif[] = await res.json();
        const fresh = items.filter((n) => !seen.current.has(n.id));
        for (const n of fresh) {
          seen.current.add(n.id);
          if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            try {
              new Notification(n.title, { body: n.body });
            } catch {
              /* noop */
            }
          }
        }
        if (fresh.length) {
          await fetch(`${API_BASE}/api/kernel/notifications/read`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids: fresh.map((n) => n.id) }),
          });
        }
      } catch {
        /* offline / backend down — ignore */
      }
    };

    poll();
    const iv = setInterval(() => {
      if (!stopped) poll();
    }, 20000);
    return () => {
      stopped = true;
      clearInterval(iv);
    };
  }, []);

  return null;
}
