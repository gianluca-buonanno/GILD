"use client";

import { useCallback, useEffect, useState } from "react";

import { API_BASE, getJSON, postJSON } from "@/lib/api";

export type Attachment = {
  id: string;
  source_id: string;
  name: string;
  size: number;
  saved: boolean;
  status: "indexing" | "ready" | "error" | "missing";
  note: string;
  chunks: number;
};

/** Mirrors ingest.MAX_FILE_BYTES on the backend — rejected client-side so the user hears about it
 *  immediately instead of after a 25 MB upload. */
export const MAX_UPLOAD_BYTES = 25_000_000;

export function humanSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Files attached to the current chat. Upload reuses the Documents ingest pipeline (every format
 * it already handles — PDF, Office, OpenDocument, EPUB, HTML, text/code, plus OCR for images and
 * scanned PDFs), so nothing about extraction lives here.
 *
 * Attaching a file to a chat that hasn't been sent to yet creates the session server-side;
 * `onSession` hands that id back so the client adopts it.
 */
export function useAttachments(sessionId: string | null, onSession: (id: string) => void) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [rejected, setRejected] = useState<string[]>([]);

  const refresh = useCallback(async (id: string | null) => {
    if (!id) {
      setItems([]);
      return [] as Attachment[];
    }
    try {
      const rows = await getJSON<Attachment[]>(`/api/m/chat/attachments/${id}`);
      setItems(rows);
      return rows;
    } catch {
      return [] as Attachment[];
    }
  }, []);

  useEffect(() => {
    void refresh(sessionId);
  }, [sessionId, refresh]);

  // Ingestion (extraction, OCR, embedding) runs in the background. Poll only while something is
  // still indexing — `pending` is a plain boolean so the interval is created once when it flips
  // true and torn down when it flips false, rather than on every poll result.
  const pending = items.some((a) => a.status === "indexing");
  useEffect(() => {
    if (!pending || !sessionId) return;
    const t = setInterval(() => void refresh(sessionId), 1500);
    return () => clearInterval(t);
  }, [pending, sessionId, refresh]);

  const upload = useCallback(
    async (files: File[], saveToWorkspace: boolean) => {
      const usable = files.filter((f) => f.size <= MAX_UPLOAD_BYTES);
      const tooBig = files.filter((f) => f.size > MAX_UPLOAD_BYTES).map((f) => f.name);
      setRejected(tooBig);
      if (usable.length === 0) return;

      setBusy(true);
      try {
        const fd = new FormData();
        for (const f of usable) fd.append("files", f, f.name);
        if (sessionId) fd.append("session_id", sessionId);
        fd.append("save_to_workspace", String(saveToWorkspace));
        const res = await fetch(`${API_BASE}/api/m/chat/attachments/upload`, { method: "POST", body: fd });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { session_id: string; attachments: Attachment[] };
        if (data.session_id && data.session_id !== sessionId) onSession(data.session_id);
        setItems(data.attachments ?? []);
      } catch {
        setRejected((p) => [...p, "Upload failed — the file could not be read."]);
      } finally {
        setBusy(false);
      }
    },
    [sessionId, onSession],
  );

  /** Move one attachment between the Workspace and this chat, after the fact. */
  const setSaved = useCallback(
    async (attachmentId: string, saved: boolean) => {
      setItems((p) => p.map((a) => (a.id === attachmentId ? { ...a, saved } : a)));
      try {
        await postJSON(`/api/m/chat/attachments/item/${attachmentId}/saved`, { saved });
      } finally {
        await refresh(sessionId);
      }
    },
    [sessionId, refresh],
  );

  const remove = useCallback(
    async (attachmentId: string) => {
      setItems((p) => p.filter((a) => a.id !== attachmentId));
      try {
        await fetch(`${API_BASE}/api/m/chat/attachments/item/${attachmentId}`, { method: "DELETE" });
      } finally {
        await refresh(sessionId);
      }
    },
    [sessionId, refresh],
  );

  const dismissRejected = useCallback(() => setRejected([]), []);

  return { items, busy, rejected, upload, remove, setSaved, dismissRejected };
}
