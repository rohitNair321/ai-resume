import { Injectable } from '@angular/core';

export interface RunnableTestCase {
  input: string;
  expectedOutput: string;
  explanation?: string;
}

export interface TestCaseRunResult {
  input: string;
  expectedOutput: string;
  actualOutput: string;
  passed: boolean;
  error?: string;
}

export interface CodeRunResult {
  supported: boolean;
  language: string;
  timedOut: boolean;
  runtimeMs: number;
  logs: string[];
  error: string | null;
  note?: string | null;
  testResults: TestCaseRunResult[];
  passedCount: number;
  totalCount: number;
}

const TIMEOUT_MS = 3000;

/**
 * Milestone A.5 — Zero-server-cost sandboxed JavaScript/TypeScript runner using
 * an isolated ephemeral Web Worker with a hard 3-second infinite-loop kill switch.
 * Captures `console.log`/`warn`/`error` and evaluates AI-generated test cases
 * against the candidate's declared function.
 */
@Injectable({ providedIn: 'root' })
export class CodeRunnerService {

  isBrowserRunnable(language: string): boolean {
    const lang = (language || '').toLowerCase();
    return lang === 'javascript' || lang === 'typescript';
  }

  run(code: string, language: string, testCases: RunnableTestCase[] = []): Promise<CodeRunResult> {
    const lang = (language || 'javascript').toLowerCase();

    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return Promise.resolve({
        supported: false,
        language: lang,
        timedOut: false,
        runtimeMs: 0,
        logs: [],
        error: 'In-browser code execution requires a browser environment with Web Workers.',
        testResults: [],
        passedCount: 0,
        totalCount: testCases.length,
      });
    }

    if (!this.isBrowserRunnable(lang)) {
      return Promise.resolve({
        supported: false,
        language: lang,
        timedOut: false,
        runtimeMs: 0,
        logs: [],
        error: `Live in-browser execution currently supports JavaScript and TypeScript. Use "Review Code" for AI Big-O & correctness feedback on ${language}.`,
        testResults: [],
        passedCount: 0,
        totalCount: testCases.length,
      });
    }

    const executableCode = lang === 'typescript' ? this._stripBasicTypeScript(code) : code;
    const workerSource = this._buildWorkerScript();
    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);

    return new Promise<CodeRunResult>((resolve) => {
      let settled = false;
      const worker = new Worker(workerUrl);
      const startedAt = performance.now();

      const cleanup = () => {
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          supported: true,
          language: lang,
          timedOut: true,
          runtimeMs: TIMEOUT_MS,
          logs: [],
          error: `Time Limit Exceeded (${TIMEOUT_MS / 1000}s) — check for an infinite loop or heavy recursion.`,
          testResults: [],
          passedCount: 0,
          totalCount: testCases.length,
        });
      }, TIMEOUT_MS);

      worker.onmessage = (e: MessageEvent) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        const data = e.data ?? {};
        const results: TestCaseRunResult[] = Array.isArray(data.testResults) ? data.testResults : [];
        const capturedLogs: string[] = Array.isArray(data.logs) ? data.logs : [];
        let diagnosticNote: string | null = data.note ?? null;
        if (!data.error && results.length === 0 && capturedLogs.length === 0 && !diagnosticNote) {
          diagnosticNote = 'Code executed with no console output. Add console.log(...) statements to inspect values, or click "Review Code" for AI Big-O and edge-case feedback.';
        }
        resolve({
          supported: true,
          language: lang,
          timedOut: false,
          runtimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
          logs: capturedLogs,
          error: data.error ?? null,
          note: diagnosticNote,
          testResults: results,
          passedCount: results.filter(result => result.passed).length,
          totalCount: results.length,
        });
      };

      worker.onerror = (err: ErrorEvent) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve({
          supported: true,
          language: lang,
          timedOut: false,
          runtimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
          logs: [],
          error: err?.message || 'Execution error in sandbox worker.',
          testResults: [],
          passedCount: 0,
          totalCount: testCases.length,
        });
      };

      worker.postMessage({ code: executableCode, testCases });
    });
  }

  /**
   * Lightweight TypeScript erasure for common interview function annotations
   * (parameter types, return types, `as Type`, `interface`/`type` declarations)
   * so TypeScript solutions run directly in the JS Web Worker with zero bundle bloat.
   */
  private _stripBasicTypeScript(src: string): string {
    return src
      // Remove simple interface / type blocks
      .replace(/^\s*(?:export\s+)?interface\s+\w+[^{]*\{[^}]*\}/gm, '')
      .replace(/^\s*(?:export\s+)?type\s+\w+\s*=\s*[^;]+;/gm, '')
      // Remove function return type annotations: ): number[] {  or ): void =>
      .replace(/\)\s*:\s*[A-Za-z0-9_<>\[\]|\s,&?]+(?=\s*(?:\{|=>))/g, ')')
      // Remove parameter type annotations inside parens: (nums: number[], target: number)
      .replace(/([A-Za-z_$][\w$]*)\s*\??\s*:\s*(?:string|number|boolean|any|unknown|void|never|object|Record<[^>]+>|Map<[^>]+>|Set<[^>]+>|Array<[^>]+>|[A-Za-z_$][\w$]*(?:<[^>]+>)?(?:\[\])*)(?=\s*[,)=])/g, '$1')
      // Remove `as SomeType` assertions
      .replace(/\s+as\s+[A-Za-z_$][\w$<>[\]| ]*/g, '')
      // Remove leading `export ` keyword
      .replace(/^\s*export\s+(default\s+)?/gm, '');
  }

  private _buildWorkerScript(): string {
    return `
      const formatVal = (v) => {
        if (v === undefined) return 'undefined';
        if (typeof v === 'string') return v;
        try { return JSON.stringify(v); } catch { return String(v); }
      };

      const deepEqual = (a, b) => {
        if (Object.is(a, b)) return true;
        if (typeof a !== typeof b || a === null || b === null) return false;
        if (Array.isArray(a) && Array.isArray(b)) {
          if (a.length !== b.length) return false;
          for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
          return true;
        }
        if (typeof a === 'object') {
          const ka = Object.keys(a), kb = Object.keys(b);
          if (ka.length !== kb.length) return false;
          return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
        }
        return false;
      };

      const parseExpr = (raw) => {
        const s = String(raw ?? '').trim();
        if (!s) return undefined;
        try { return JSON.parse(s); } catch {}
        try { return Function('"use strict"; return (' + s + ');')(); } catch { return s; }
      };

      const splitTopLevel = (str) => {
        const parts = [];
        let depth = 0, quote = null, cur = '';
        for (let i = 0; i < str.length; i++) {
          const ch = str[i];
          if (quote) {
            cur += ch;
            if (ch === quote && str[i - 1] !== '\\\\') quote = null;
            continue;
          }
          if (ch === '"' || ch === "'" || ch === '\`') { quote = ch; cur += ch; continue; }
          if (ch === '[' || ch === '{' || ch === '(') { depth++; cur += ch; continue; }
          if (ch === ']' || ch === '}' || ch === ')') { depth--; cur += ch; continue; }
          if (ch === ',' && depth === 0) {
            parts.push(cur.trim());
            cur = '';
            continue;
          }
          cur += ch;
        }
        if (cur.trim()) parts.push(cur.trim());
        return parts;
      };

      const parseArgs = (inputStr) => {
        const parts = splitTopLevel(String(inputStr ?? '').trim());
        if (parts.length === 0) return [];
        return parts.map(part => {
          const eqMatch = part.match(/^[A-Za-z_$][\\w$]*\\s*=\\s*([\\s\\S]+)$/);
          return parseExpr(eqMatch ? eqMatch[1] : part);
        });
      };

      const detectEntryFunction = (code) => {
        const fnMatch = code.match(/function\\s+([A-Za-z_$][\\w$]*)\\s*\\(/);
        if (fnMatch) return fnMatch[1];
        const varMatch = code.match(/(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>/);
        if (varMatch) return varMatch[1];
        const exprMatch = code.match(/(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*function/);
        if (exprMatch) return exprMatch[1];
        return null;
      };

      const detectClassName = (code) => {
        const classMatch = code.match(/class\\s+([A-Za-z_$][\\w$]*)\\s*(?:extends\\s+[A-Za-z_$][\\w$]*\\s*)?\\{/);
        return classMatch ? classMatch[1] : null;
      };

      self.onmessage = (ev) => {
        const { code, testCases } = ev.data || {};
        const logs = [];
        const safeConsole = {
          log: (...a) => logs.push(a.map(formatVal).join(' ')),
          warn: (...a) => logs.push('[warn] ' + a.map(formatVal).join(' ')),
          error: (...a) => logs.push('[error] ' + a.map(formatVal).join(' ')),
          info: (...a) => logs.push(a.map(formatVal).join(' ')),
        };

        try {
          const fnName = detectEntryFunction(code || '');
          const className = fnName ? null : detectClassName(code || '');
          const wrapperSrc = fnName
            ? code + '\\n; return typeof ' + fnName + ' === "function" ? ' + fnName + ' : null;'
            : code + '\\n; return null;';
          const factory = new Function('console', wrapperSrc);
          const entryFn = factory(safeConsole);

          const testResults = [];
          let note = null;
          if (entryFn && Array.isArray(testCases) && testCases.length > 0) {
            for (const tc of testCases) {
              try {
                const args = parseArgs(tc.input);
                const actual = entryFn(...args);
                const expected = parseExpr(tc.expectedOutput);
                const passed = deepEqual(actual, expected) ||
                  formatVal(actual).trim() === String(tc.expectedOutput ?? '').trim();
                testResults.push({
                  input: tc.input,
                  expectedOutput: tc.expectedOutput,
                  actualOutput: formatVal(actual),
                  passed,
                });
              } catch (tcErr) {
                testResults.push({
                  input: tc.input,
                  expectedOutput: tc.expectedOutput,
                  actualOutput: '',
                  passed: false,
                  error: tcErr?.message || String(tcErr),
                });
              }
            }
          } else if (className && logs.length === 0) {
            note = 'Class "' + className + '" compiled cleanly! Auto-test runner expects a top-level function — add console.log(...) calls below your class to run it locally, or click "Review Code" for AI evaluation.';
          }

          self.postMessage({ logs: logs.slice(0, 100), error: null, note, testResults });
        } catch (err) {
          self.postMessage({ logs: logs.slice(0, 100), error: err?.message || String(err), note: null, testResults: [] });
        }
      };
    `;
  }
}
