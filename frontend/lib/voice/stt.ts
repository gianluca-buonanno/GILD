import { API_BASE } from "@/lib/api";

export type VoiceStatus = {
  installed: boolean;
  model: string;
  loaded: string | null;
  models: { id: string; label: string; size_mb: number }[];
};

export type SttResult = {
  text: string;
  /** Human-readable reason this segment produced nothing. Empty text with no error simply means
   *  Whisper heard no speech. */
  error?: string;
};

/**
 * The backend answers 200 with an `error` code rather than an HTTP error, so a failed transcription
 * is indistinguishable from silence unless we translate these. Every one of them used to be
 * swallowed, which is how a whole recording could end with nothing on screen and no explanation.
 */
const REASON: Record<string, string> = {
  whisper_not_installed: "Local speech-to-text isn't installed on the backend.",
  bad_audio: "The recorded audio couldn't be decoded — the capture may be corrupt.",
  transcribe_failed: "Whisper failed while transcribing. Check the backend log for details.",
  too_large: "An audio segment was too large to transcribe.",
  no_audio: "A segment reached the transcriber empty.",
};

/** Send a WAV blob to the LOCAL Whisper backend (loopback) and get the transcript back. */
export async function transcribeWav(wav: Blob, model?: string): Promise<SttResult> {
  const url = `${API_BASE}/api/m/voice/transcribe${model ? `?model=${encodeURIComponent(model)}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav });
  } catch {
    return { text: "", error: "Couldn't reach the GILD backend to transcribe. Is it still running?" };
  }
  if (!res.ok) return { text: "", error: `The transcriber returned HTTP ${res.status}.` };
  let data: { text?: string; error?: string };
  try {
    data = (await res.json()) as { text?: string; error?: string };
  } catch {
    return { text: "", error: "The transcriber sent a response GILD couldn't read." };
  }
  if (data.error) return { text: "", error: REASON[data.error] ?? `Transcription failed (${data.error}).` };
  return { text: (data.text ?? "").trim() };
}
