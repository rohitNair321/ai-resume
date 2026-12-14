import { Injectable, signal } from '@angular/core';

/**
 * Phase 14.1 — browser-native voice for the mock interview: SpeechSynthesis (the
 * interviewer speaks the question) + SpeechRecognition (transcribe the spoken answer).
 * Zero infra, no API cost, private to the device. Wrapped as a service so a higher-quality
 * provider (NVIDIA Riva / Whisper) can replace the internals without touching the component.
 */
@Injectable({ providedIn: 'root' })
export class VoiceService {
  private readonly synth: SpeechSynthesis | null =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private recognition: any = null;
  private finalTranscript = '';

  readonly speaking  = signal(false);
  readonly listening = signal(false);

  readonly ttsSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;
  readonly asrSupported =
    typeof window !== 'undefined' &&
    !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  constructor() {
    if (this.asrSupported) {
      const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
      const rec = new SR();
      rec.lang = 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      this.recognition = rec;
    }
  }

  // ── Text-to-speech (interviewer voice) ─────────────────────────────────────

  /** Speak text; `onEnd` fires when finished (or immediately if TTS is unavailable). */
  speak(text: string, onEnd?: () => void): void {
    if (!this.ttsSupported || !this.synth || !text.trim()) { onEnd?.(); return; }
    this.synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1; u.pitch = 1; u.lang = 'en-US';
    u.onstart = () => this.speaking.set(true);
    u.onend   = () => { this.speaking.set(false); onEnd?.(); };
    u.onerror = () => { this.speaking.set(false); onEnd?.(); };
    this.synth.speak(u);
  }

  stopSpeaking(): void {
    this.synth?.cancel();
    this.speaking.set(false);
  }

  // ── Speech-to-text (spoken answer) ─────────────────────────────────────────

  /** Start transcribing. `onResult` streams the running transcript (interim + final). */
  startListening(onResult: (text: string) => void, onEnd?: () => void): void {
    if (!this.recognition || this.listening()) return;
    this.finalTranscript = '';
    this.recognition.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) this.finalTranscript += t + ' ';
        else interim = t;
      }
      onResult((this.finalTranscript + interim).trimStart());
    };
    this.recognition.onend   = () => { this.listening.set(false); onEnd?.(); };
    this.recognition.onerror = () => { this.listening.set(false); };
    this.listening.set(true);
    try { this.recognition.start(); }
    catch { this.listening.set(false); }
  }

  stopListening(): void {
    if (this.recognition && this.listening()) {
      try { this.recognition.stop(); } catch { /* already stopped */ }
    }
    this.listening.set(false);
  }

  /** Stop both channels — call on teardown / navigation. */
  stopAll(): void {
    this.stopSpeaking();
    this.stopListening();
  }
}
