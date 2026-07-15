// Local microphone capture for GILD Voice.
//
// Audio is captured as raw PCM via the Web Audio API and encoded to a 16-bit mono WAV in the browser,
// then sent to the LOCAL Whisper backend over loopback — it never touches the network. We prefer a
// 16 kHz AudioContext (Whisper's native rate) so no resampling is needed either end.

export function supportsMic(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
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

/** Captures the mic into a rolling buffer. `takeWav()` drains what's buffered (for meeting segments
 *  or a full push-to-talk utterance); `level` is a 0–1 loudness for a VU meter. */
export class MicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  level = 0;
  sampleRate = 16000;

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ sampleRate: 16000 });
    } catch {
      ctx = new Ctor(); // some browsers ignore a forced rate — backend resamples if needed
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
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      this.level = Math.min(1, Math.sqrt(sum / input.length) * 5);
    };
    this.source.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    if (ctx.state === "suspended") await ctx.resume();
  }

  hasAudio(): boolean {
    return this.chunks.reduce((n, c) => n + c.length, 0) > this.sampleRate * 0.15; // > ~0.15s
  }

  /** Drain the buffered audio to a WAV blob (or null if there's essentially nothing). */
  takeWav(): Blob | null {
    if (!this.hasAudio()) {
      this.chunks = [];
      return null;
    }
    const wav = encodeWav(this.chunks, this.sampleRate);
    this.chunks = [];
    return wav;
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
