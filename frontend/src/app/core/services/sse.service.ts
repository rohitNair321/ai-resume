import { Injectable, NgZone } from '@angular/core';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class SseService {

  constructor(private zone: NgZone) {}

  connectWithPost(url: string, body: FormData): Observable<any> {
    return new Observable(observer => {
      const controller = new AbortController();

      const token = localStorage.getItem('auth_token');
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      fetch(url, {
        method: 'POST',
        body,
        headers,
        credentials: 'include',   // required when backend has credentials: true
        signal: controller.signal,
      })
        .then(async response => {
          if (!response.ok) {
            let errMsg = `Request failed (${response.status})`;
            try {
              const errJson = await response.json();
              if (typeof errJson?.message === 'string' && errJson.message.trim()) {
                errMsg = errJson.message;
              } else if (Array.isArray(errJson?.message) && errJson.message.length) {
                errMsg = errJson.message.join('. ');
              }
            } catch { /* non-JSON error body */ }
            const err: any = new Error(errMsg);
            err.status = response.status;
            throw err;
          }

          const reader = response.body?.getReader();
          if (!reader) throw new Error('No response body');

          const decoder = new TextDecoder();
          let buffer = '';

          const emitFrame = (part: string): void => {
            let eventName = '';
            const dataLines: string[] = [];

            for (const line of part.split('\n')) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }

            const data = dataLines.join('\n').trim();
            if (!data) return;

            try {
              const parsed = JSON.parse(data);
              if (eventName) parsed._event = eventName;
              this.zone.run(() => observer.next(parsed));
            } catch {
              // malformed chunk — skip
            }
          };

          const pump = (): Promise<void> =>
            reader.read().then(({ done, value }) => {
              if (done) {
                // Flush remaining UTF-8 bytes and any trailing SSE block without a final \n\n
                buffer = (buffer + decoder.decode()).replace(/\r\n/g, '\n');
                if (buffer.trim()) {
                  for (const part of buffer.split('\n\n')) {
                    emitFrame(part);
                  }
                }
                this.zone.run(() => observer.complete());
                return;
              }

              // Normalize CRLF after concatenation so \r\n split across chunk boundaries never survives
              buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
              const parts = buffer.split('\n\n');
              buffer = parts.pop() ?? '';

              for (const part of parts) {
                emitFrame(part);
              }

              return pump();
            });

          pump().catch(err => {
            if (err?.name !== 'AbortError') {
              this.zone.run(() => observer.error(err));
            }
          });
        })
        .catch(err => {
          if (err?.name !== 'AbortError') {
            this.zone.run(() => observer.error(err));
          }
        });

      return () => controller.abort();
    });
  }
}
