import { Injectable } from '@angular/core';
import { signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class TypingService {

  createTypingSignal() {
    const text = signal('');
    let queue: string[] = [];
    let isTyping = false;

    const process = () => {
      if (queue.length === 0) {
        isTyping = false;
        return;
      }

      isTyping = true;
      const next = queue.shift();

      text.update(t => t + next);

      setTimeout(process, 15); // speed control
    };

    return {
      text,
      push(chunk: string) {
        queue.push(...chunk.split(''));
        if (!isTyping) process();
      },
      reset() {
        text.set('');
        queue = [];
      }
    };
  }
}