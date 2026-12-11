// Local microphone capture for GILD Voice.
//
// Audio is captured as raw PCM via the Web Audio API and encoded to a 16-bit mono WAV in the browser,
// then sent to the LOCAL Whisper backend over loopback — it never touches the network. We prefer a
// 16 kHz AudioContext (Whisper's native rate) so no resampling is needed either end.

export function supportsMic(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

export type MicDevice = { deviceId: string; label: string };

/** Available microphones. Labels are only populated once mic permission has been granted, so this
 *  is worth re-reading after the first successful `start()`. */
export async function listMics(): Promise<MicDevice[]> {
  if (!supportsMic() || !navigator.mediaDevices.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "audioinput")
      .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  } catch {
    return [];
  }
}

/** Encode accumulated Float32 mono chunks as a 16-bit PCM WAV blob. */
function encodeWav(chunks: Float32Array[], sampleRate: number): Blob {
  let length = 0;
  for (const c of chunks) length += c.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // format = PCM
  view.setUint16(22, 1, true); // channels = mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, length * 2, true);
  let p = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, p += 2) {
      const s = Math.max(-1, Math.min(1, c[i]));
      view.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Blob([view], { type: "audio/wav" });
}

export type MicOptions = {
  /** Specific input device, from `listMics()`. Omitted = the system default. */
  deviceId?: string;
  /** Skip the 16 kHz AudioContext and run at the device's own rate (the backend resamples).
   *  Used as an automatic fallback when a forced rate yields digital silence. */
  nativeRate?: boolean;
};

/** Captures the mic into a rolling buffer. `takeWav()` drains what's buffered (for meeting segments
 *  or a full push-to-talk utterance); `level` is a 0–1 loudness for a VU meter. */
export class MicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private opts: MicOptions;
  level = 0;
  sampleRate = 16000;
  /** Loudest sample seen since start. Stays at exactly 0 only when the device is handing us digital
   *  silence — a muted or wrong input — which is very different from "a quiet room". */
  peak = 0;
  /** Total samples the device has delivered, including ones already drained by takeWav(). */
  captured = 0;

  constructor(opts: MicOptions = {}) {
    this.opts = opts;
  }

  async start(): Promise<void> {
    const audio: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    if (this.opts.deviceId) audio.deviceId = { exact: this.opts.deviceId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let ctx: AudioContext;
    if (this.opts.nativeRate) {
      ctx = new Ctor();
    } else {
      try {
        ctx = new Ctor({ sampleRate: 16000 });
      } catch {
        ctx = new Ctor(); // some browsers ignore a forced rate — backend resamples if needed
      }
    }
    this.ctx = ctx;
    this.sampleRate = ctx.sampleRate;
    this.source = ctx.createMediaStreamSource(this.stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    this.processor = proc;
    // A ScriptProcessor only runs while connected to a destination; route through a muted gain so
    // the mic is never played back (no feedback).
    const mute = ctx.createGain();
    mute.gain.value = 0;
    proc.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(input));
      let sum = 0;
      let peak = this.peak;
      for (let i = 0; i < input.length; i++) {
        const v = input[i];
        sum += v * v;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
      this.peak = peak;
      this.captured += input.length;
      this.level = Math.min(1, Math.sqrt(sum / input.length) * 5);
    };
    this.source.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    if (ctx.state === "suspended") await ctx.resume();
  }

  /** Seconds of audio waiting to be drained. */
  buffered(): number {
    let n = 0;
    for (const c of this.chunks) n += c.length;
    return n / this.sampleRate;
  }

  hasAudio(): boolean {
    return this.chunks.reduce((n, c) => n + c.length, 0) > this.sampleRate * 0.15; // > ~0.15s
  }

  /**
   * Drain buffered audio to a WAV blob (or null if there's essentially nothing).
   *
   * `maxSeconds` caps how much a single call takes and LEAVES the remainder buffered. Whisper on a
   * CPU can fall behind real time, and without a cap the backlog grew without bound until a request
   * blew past the backend's size limit and the rest of the meeting vanished. Bounded slices mean a
   * backlog just becomes several requests.
   */
  takeWav(maxSeconds?: number): Blob | null {
    const limit = maxSeconds && maxSeconds > 0 ? Math.floor(maxSeconds * this.sampleRate) : Infinity;
    const take: Float32Array[] = [];
    let total = 0;
    while (this.chunks.length && total < limit) {
      const c = this.chunks[0];
      if (total + c.length <= limit) {
        take.push(c);
        total += c.length;
        this.chunks.shift();
      } else {
        const room = limit - total;
        take.push(c.subarray(0, room));
        this.chunks[0] = c.subarray(room);
        total += room;
      }
    }
    if (total <= this.sampleRate * 0.15) return null; // too short to be speech
    return encodeWav(take, this.sampleRate);
  }

  stop(): void {
    try {
      this.processor?.disconnect();
    } catch {
      /* already gone */
    }
    try {
      this.source?.disconnect();
    } catch {
      /* already gone */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
    this.level = 0;
  }
}
