import { API_BASE } from "@/lib/api";

export type VoiceStatus = {
  installed: boolean;
  model: string;
  loaded: string | null;
  models: { id: string; label: string; size_mb: number }[];
};

/** Send a WAV blob to the LOCAL Whisper backend (loopback) and get the transcript back. */
export async function transcribeWav(wav: Blob, model?: string): Promise<string> {
  const url = `${API_BASE}/api/m/voice/transcribe${model ? `?model=${encodeURIComponent(model)}` : ""}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: wav,
  });
  if (!res.ok) throw new Error(`Transcription failed (${res.status})`);
  const data = (await res.json()) as { text?: string; error?: string };
  if (data.error === "whisper_not_installed") throw new Error("whisper_not_installed");
  return (data.text ?? "").trim();
}
