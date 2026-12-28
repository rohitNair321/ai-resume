import { Injectable, NgZone, inject, signal } from '@angular/core';

const MAX_CONSECUTIVE_SILENT_RESTARTS = 6;

/**
 * Phase 14.1 — browser-native voice for the mock interview: SpeechSynthesis (the
 * interviewer speaks the question) + SpeechRecognition (transcribe the spoken answer).
 * Zero infra, no API cost, private to the device. Wrapped inside `NgZone.run(...)` so
 * `OnPush` components receive live transcript & status updates immediately.
 */
@Injectable({ providedIn: 'root' })
export class VoiceService {
  private readonly zone = inject(NgZone);
  private readonly synth: SpeechSynthesis | null =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private recognition: any = null;
  private committedTranscript = '';
  private userWantsListening = false;
  private silentRestartCount = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private activeResultCallback: ((text: string) => void) | null = null;
  private activeEndCallback: (() => void) | null = null;

  readonly speaking  = signal(false);
  readonly listening = signal(false);
  readonly error     = signal<string | null>(null);

  readonly ttsSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;
  readonly asrSupported =
    typeof window !== 'undefined' &&
    !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  constructor() {
    if (this.asrSupported) {
      const SpeechRecognitionCtor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
      const recognizer = new SpeechRecognitionCtor();
      const browserLang = typeof navigator !== 'undefined' ? navigator.language : '';
      // Prefer user's English locale (e.g. en, en-IN, en-GB, en-US) for sharper accent recognition
      recognizer.lang = /^en([-_]|$)/i.test(browserLang) ? browserLang : 'en-IN';
      recognizer.continuous = true;
      recognizer.interimResults = true;
      this.recognition = recognizer;
    }
  }

  // ── Text-to-speech (interviewer voice) ─────────────────────────────────────

  /** Speaks a question aloud; invokes `onEnd` when playback finishes (or immediately if unsupported). */
  speak(text: string, onEnd?: () => void): void {
    if (!this.ttsSupported || !this.synth || !text.trim()) { onEnd?.(); return; }
    this.synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.lang = 'en-US';
    utterance.onstart = () => this.zone.run(() => this.speaking.set(true));
    utterance.onend   = () => this.zone.run(() => { this.speaking.set(false); onEnd?.(); });
    utterance.onerror = () => this.zone.run(() => { this.speaking.set(false); onEnd?.(); });
    this.synth.speak(utterance);
  }

  /** Immediately cancels any active speech synthesis playback. */
  stopSpeaking(): void {
    this.synth?.cancel();
    this.speaking.set(false);
  }

  // ── Speech-to-text (spoken answer with auto-restart & append mode) ─────────

  /**
   * Starts continuous dictation in append mode so existing typed/spoken text is preserved.
   * Automatically restarts browser SpeechRecognition across natural thinking pauses up to a
   * bounded idle limit (`MAX_CONSECUTIVE_SILENT_RESTARTS`), stopping immediately on `stopListening()`.
   */
  startListening(
    onResult: (text: string) => void,
    onEnd?: () => void,
    existingText = '',
  ): void {
    if (!this.recognition || this.listening()) return;

    this._clearRestartTimer();
    this.error.set(null);
    this.userWantsListening = true;
    this.silentRestartCount = 0;
    this.activeResultCallback = onResult;
    this.activeEndCallback = onEnd ?? null;

    const trimmedBase = existingText.trimEnd();
    this.committedTranscript = trimmedBase ? `${trimmedBase} ` : '';

    this.recognition.onresult = (event: any) => {
      this.zone.run(() => {
        this.silentRestartCount = 0;
        let interimTranscript = '';
        for (let idx = event.resultIndex; idx < event.results.length; idx++) {
          const segment = event.results[idx][0].transcript;
          if (event.results[idx].isFinal) {
            this.committedTranscript += `${segment.trim()} `;
          } else {
            interimTranscript += segment;
          }
        }
        this.activeResultCallback?.((this.committedTranscript + interimTranscript).trimStart());
      });
    };

    this.recognition.onend = () => {
      this.zone.run(() => {
        // Browser ASR silently fires `onend` during natural pauses; restart while active up to idle cap.
        if (this.userWantsListening) {
          if (this.silentRestartCount >= MAX_CONSECUTIVE_SILENT_RESTARTS) {
            this.userWantsListening = false;
            this.listening.set(false);
            this.error.set('Microphone paused after extended silence. Click Speak to continue your answer.');
            this.activeEndCallback?.();
            return;
          }
          this.silentRestartCount++;
          this._clearRestartTimer();
          this.restartTimer = setTimeout(() => {
            this.zone.run(() => {
              if (!this.userWantsListening || !this.recognition) return;
              try {
                this.recognition.start();
              } catch {
                this.userWantsListening = false;
                this.listening.set(false);
                this.activeEndCallback?.();
              }
            });
          }, 180);
          return;
        }
        this.listening.set(false);
        this.activeEndCallback?.();
      });
    };

    this.recognition.onerror = (event: any) => {
      this.zone.run(() => {
        const code = String(event?.error ?? '');
        // Ignore transient `no-speech` pauses — `onend` will cleanly auto-restart up to idle cap.
        if (code === 'no-speech' || code === 'aborted') return;

        this.userWantsListening = false;
        this.listening.set(false);
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          this.error.set('Microphone permission was blocked. Allow microphone access in your browser to dictate answers.');
        } else if (code === 'network') {
          this.error.set('Browser speech recognition hit a network error. You can type or retry Speak.');
        } else {
          this.error.set('Voice recognition stopped unexpectedly. Click Speak to continue.');
        }
      });
    };

    this.listening.set(true);
    try {
      this.recognition.start();
    } catch {
      this.userWantsListening = false;
      this.listening.set(false);
      this.error.set('Could not start microphone right now. Please try again.');
    }
  }

  /** Stops speech recognition cleanly, cancels any scheduled restart timer, and clears errors. */
  stopListening(): void {
    this.userWantsListening = false;
    this.silentRestartCount = 0;
    this._clearRestartTimer();
    if (this.recognition && this.listening()) {
      try { this.recognition.stop(); } catch { /* already stopped */ }
    }
    this.listening.set(false);
  }

  /** Stops both TTS and ASR channels and clears sticky voice errors — call on teardown/navigation. */
  stopAll(): void {
    this.stopSpeaking();
    this.stopListening();
    this.error.set(null);
    this.activeResultCallback = null;
    this.activeEndCallback = null;
  }

  private _clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }
}
