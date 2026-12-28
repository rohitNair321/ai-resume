/**
 * PrepAI Studio — Phase 3 Lean Playwright Multi-Viewport & Light/Dark CSS Torture Audit
 *
 * Serves the compiled Angular production bundle (`dist/portfolio-site/browser`) on an
 * ephemeral localhost port, mocks backend APIs ($0 AI quota), and audits Desktop (1440x900),
 * Tablet (768x1024), and iPhone 16 (390x844) in both Light & Obsidian-Emerald Dark modes for:
 *  - Zero uncaught page errors / console errors
 *  - Zero horizontal overflow (scrollWidth <= innerWidth)
 *  - Zero unlabeled / blank visible buttons
 *  - Obsidian-Emerald + Mimas UI theme token alignment (`data-mi-mode`, `--background`)
 *  - Interactive Mimas UI `<mi-select>` & `<mi-drawer>` Focus Study Reader rendering
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist/portfolio-site/browser');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(`Missing production bundle at ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

// Resolve playwright-core from local node_modules or global npm cache
const require = createRequire(import.meta.url);
function loadPlaywright() {
  const candidates = [
    'playwright-core',
    'playwright',
    path.join(process.env.APPDATA || '', 'npm/node_modules/openclaw/node_modules/playwright-core'),
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch { /* try next */ }
  }
  throw new Error('Could not resolve playwright-core. Install playwright-core or playwright.');
}

const { chromium } = loadPlaywright();

function findLocalChromiumExecutable() {
  const pwRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (!fs.existsSync(pwRoot)) return undefined;
  const dirs = fs.readdirSync(pwRoot)
    .filter(name => name.startsWith('chromium_headless_shell-') || name.startsWith('chromium-'))
    .sort()
    .reverse();
  for (const dir of dirs) {
    const candidates = [
      path.join(pwRoot, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
      path.join(pwRoot, dir, 'chrome-win64', 'chrome.exe'),
      path.join(pwRoot, dir, 'chrome-win', 'chrome.exe'),
    ];
    for (const exe of candidates) {
      if (fs.existsSync(exe)) return exe;
    }
  }
  return undefined;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

function startStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rawPath = (req.url || '/').split('?')[0].split('#')[0];
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }

      const normalizedSubPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      let filePath = path.resolve(resolvedRoot, normalizedSubPath);
      const rel = path.relative(resolvedRoot, filePath);
      const escapesRoot = rel.startsWith('..') || path.isAbsolute(rel);

      if (escapesRoot || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(resolvedRoot, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const MOCK_USER = {
  id: 'u-audit-1',
  email: 'rohit.audit@prepai.dev',
  name: 'Rohit Nair',
  displayName: 'Rohit Nair',
  username: 'rohit',
  role: 'USER',
  plan: 'free',
  language: 'en',
  provider: 'email',
  createdAt: '2026-10-01T00:00:00Z',
};

const MOCK_RESUMES = [
  {
    id: 'res-1',
    name: 'Rohit Nair',
    fileName: 'Rohit_Senior_FullStack_2026.pdf',
    skills: ['Angular', 'TypeScript', 'C#', '.NET 8', 'PostgreSQL', 'RxJS'],
    skillCount: 6,
    seniorityLevel: 'Senior',
    createdAt: '2026-12-20T08:00:00Z',
  },
];

const MOCK_STUDY_GUIDE = {
  overview: 'Dependency Injection lets Angular share services across your app or keep them private to one screen.',
  keyConcepts: [
    {
      title: 'providedIn root vs Component Providers',
      explanation: 'A root service is one shared box for the whole app, while a component provider creates a fresh box that disappears when that screen closes.',
      whyUseIt: 'Controls whether state is global or resets automatically when leaving a flow.',
      whereUsed: 'Auth and API clients use root; multi-step checkout wizards use component providers.',
      benefitsAndImpact: 'Smaller production bundles via tree-shaking and zero leaked form state between visits.',
      fileName: 'src/app/core/services/api-client.service.ts',
      codeSnippet: `@Injectable({ providedIn: 'root' })\nexport class ApiClientService {\n  readonly baseUrl = '/api';\n}\n\n@Component({ selector: 'app-wizard', providers: [WizardStateService] })\nexport class WizardComponent {}`,
      codeWalkthrough: [
        "Line 1: providedIn: 'root' registers one shared singleton across the entire app.",
        'Line 6: providers on @Component creates a fresh copy for each WizardComponent instance.',
      ],
      keyTakeaway: 'Use root for shared singletons and component providers for screen-scoped state.',
    },
  ],
  commonPitfalls: [
    'Providing a stateful service in both root and a component creates two separate instances.',
    'Forgetting to clean up subscriptions in a root service causes memory leaks.',
  ],
  practicePrompt: 'Create a counter service in Angular and test component-level scoping:\n```ts\n@Injectable()\nexport class StepCounterService {\n  count = signal(0);\n}\n```',
  quiz: [
    {
      conceptTag: 'providedIn root vs Component Providers',
      question: 'When should you register a service in a component providers array instead of providedIn root?',
      options: [
        'When state must reset whenever that component unmounts',
        'When every route needs the exact same cached user token',
        'To disable TypeScript strict mode',
        'To prevent Angular from loading the component template',
      ],
      correctIndex: 0,
      explanation: 'Component-level providers tie the service lifetime strictly to that component tree.',
    },
  ],
  quizDurationSeconds: 780,
  quizAttempts: [],
};

const MOCK_PLAN = {
  id: 'plan-1',
  resumeId: 'res-1',
  domain: '5y · Senior',
  targetRole: 'Senior Angular + .NET Engineer',
  matchedSkills: ['Angular', 'TypeScript', '.NET 8', 'PostgreSQL', 'RxJS'],
  missingSkills: ['Kubernetes'],
  completedCount: 1,
  totalCount: 20,
  progress: [{ week: 1, taskIndex: 0, completedAt: '2026-12-26T10:00:00Z' }],
  createdAt: '2026-12-20T08:00:00Z',
  week1: [
    { day: 1, topic: 'Angular Lifecycle Hooks', subtopics: ['ngOnChanges', 'ngOnInit'], goal: 'Explain hook order cleanly.', estimatedMinutes: 60, difficulty: 'fundamentals', studyGuide: MOCK_STUDY_GUIDE },
    { day: 2, topic: 'Dependency Injection & Scopes', subtopics: ['Root vs Component', 'InjectionTokens'], goal: 'Master Angular DI hierarchy.', estimatedMinutes: 60, difficulty: 'fundamentals', studyGuide: MOCK_STUDY_GUIDE },
    { day: 3, topic: 'Signals & Change Detection', subtopics: ['OnPush', 'computed'], goal: 'Build glitch-free reactive UIs.', estimatedMinutes: 60, difficulty: 'fundamentals' },
    { day: 4, topic: 'ASP.NET Core Middleware Pipeline', subtopics: ['CORS order', 'ErrorHandling'], goal: 'Design resilient request pipelines.', estimatedMinutes: 60, difficulty: 'fundamentals' },
    { day: 5, topic: 'EF Core Query Performance', subtopics: ['AsNoTracking', 'N+1'], goal: 'Keep PostgreSQL queries fast.', estimatedMinutes: 60, difficulty: 'fundamentals' },
  ],
  week2: Array.from({ length: 5 }, (_, i) => ({ day: i + 1, topic: `Week 2 Topic ${i + 1}`, subtopics: ['Patterns'], goal: 'Apply patterns.', estimatedMinutes: 60, difficulty: 'intermediate' })),
  week3: Array.from({ length: 5 }, (_, i) => ({ day: i + 1, topic: `Week 3 Topic ${i + 1}`, subtopics: ['Perf'], goal: 'Optimize latency.', estimatedMinutes: 60, difficulty: 'advanced' })),
  week4: Array.from({ length: 5 }, (_, i) => ({ day: i + 1, topic: `Week 4 Topic ${i + 1}`, subtopics: ['Design'], goal: 'Nail system design.', estimatedMinutes: 60, difficulty: 'interview-ready' })),
};

async function attachApiMocks(page, authenticated) {
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();

    // Let local static assets pass straight through
    if (url.startsWith('http://127.0.0.1:')) {
      const parsed = new URL(url);
      if (parsed.pathname === '/health' || parsed.pathname.startsWith('/api/')) {
        // intercept mocked API calls on local origin
      } else {
        return route.continue();
      }
    }

    // Abort external third-party CDN/font requests cleanly so offline audit is fast & silent
    if (!url.includes('127.0.0.1') && !url.includes('onrender.com')) {
      return route.abort();
    }

    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(body),
      });

    if (url.includes('/health')) return json({ status: 'ok' });
    if (url.includes('/auth/init')) {
      return json(authenticated ? { authenticated: true, role: 'USER', user: MOCK_USER, token: 'mock-jwt' } : { authenticated: false, role: null, user: null });
    }
    if (url.includes('/resume/mine')) return json({ data: MOCK_RESUMES });
    if (url.includes('/chat/sessions/mock-session-1')) {
      return json({
        data: {
          id: 'mock-session-1',
          title: 'Senior Angular + .NET Engineer',
          resumeId: 'res-1',
          jobDescription: '',
          matchScore: 84,
          matchedSkills: ['Angular', 'TypeScript', '.NET 8', 'PostgreSQL'],
          missingSkills: ['Kubernetes', 'Redis'],
          summary: 'Strong full-stack architecture foundation.',
          questions: [], // Intentionally empty to verify the new "Generate Assessment" recovery CTA!
        },
      });
    }
    if (url.includes('/chat/sessions')) {
      return json({
        data: [
          { id: 'mock-session-1', title: 'Senior Angular + .NET Engineer', matchScore: 84, resumeId: 'res-1', createdAt: '2026-12-26T10:00:00Z', updatedAt: '2026-12-26T10:00:00Z' },
        ],
      });
    }
    if (url.includes('/career/prep-plan/mine')) {
      return json({
        data: {
          plans: [{ id: MOCK_PLAN.id, resumeId: MOCK_PLAN.resumeId, domain: MOCK_PLAN.domain, targetRole: MOCK_PLAN.targetRole, completedCount: 1, totalCount: 20, createdAt: MOCK_PLAN.createdAt }],
          activePlan: MOCK_PLAN,
        },
      });
    }
    if (url.includes('/career/roadmap/')) return json({ data: MOCK_PLAN });
    if (url.includes('/career/prep-plan/') && url.includes('/study-sheet')) return json({ data: { cached: true, studyGuide: MOCK_STUDY_GUIDE } });
    if (url.includes('/interview/assessments')) return json({ data: [] });
    if (url.includes('/interview/sessions')) return json({ data: [] });
    if (url.includes('/resume/ats-score')) {
      return json({
        data: {
          score: 86,
          parser: 'generic',
          sections: { contact: true, summary: true, experience: true, skills: true, education: true },
          missing_sections: [],
          formatting_issues: ['Avoid multi-column tables inside experience bullets.'],
          keyword_density: { total_words: 482, action_verb_count: 14, action_verb_ratio: 0.029 },
          suggestions: ['Quantify latency or throughput improvements on recent .NET 8 services.'],
        },
      });
    }
    if (url.includes('/billing/me')) {
      return json({
        data: {
          plan: 'free',
          usage: {
            resumeAnalysis: { used: 1, limit: 5 },
            mockInterview: { used: 0, limit: 3 },
            export: { used: 0, limit: 3 },
          },
        },
      });
    }
    if (url.includes('/notifications')) return json({ data: [], unreadCount: 0 });
    return json({ data: {} });
  });
}

const VIEWPORTS = [
  { name: 'Desktop', width: 1440, height: 900 },
  { name: 'Tablet', width: 768, height: 1024 },
  { name: 'iPhone16', width: 390, height: 844 },
];

const THEMES = ['light', 'dark'];

const ROUTES = [
  { label: 'Home (Guest)', hash: '#/home', auth: false },
  { label: 'Login', hash: '#/auth/login', auth: false },
  { label: 'Home (Auth + Continue Banner)', hash: '#/home', auth: true, expectMiHoverCard: true },
  { label: 'Analysis Report (Retry Assessment CTA)', hash: '#/analysis/mock-session-1', auth: true },
  { label: 'Prep Plan + Mimas Centered Dialog', hash: '#/prep-plan?planId=plan-1&week=1&day=1', auth: true, openDrawer: true, expectMiDialogOpen: true },
  { label: 'Mock & Coding + Mimas Select', hash: '#/interview', auth: true, expectMiSelect: true },
  { label: 'Settings + Mimas Select', hash: '#/settings', auth: true, expectMiSelect: true },
];

async function runAudit() {
  const { server, baseUrl } = await startStaticServer(distDir);
  const executablePath = findLocalChromiumExecutable();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const findings = [];
  let totalChecks = 0;

  try {
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        for (const routeSpec of ROUTES) {
          totalChecks++;
          const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
          const page = await context.newPage();

          await page.addInitScript(({ isDark, isAuth }) => {
            localStorage.setItem('is-dark-mode', String(isDark));
            localStorage.setItem('selected-theme-id', 'prepai-emerald');
            if (isAuth) localStorage.setItem('auth_token', 'mock-jwt');
            else localStorage.removeItem('auth_token');
          }, { isDark: theme === 'dark', isAuth: routeSpec.auth });

          const pageErrors = [];
          const consoleErrors = [];
          page.on('pageerror', (err) => pageErrors.push(err.message));
          page.on('console', (msg) => {
            if (msg.type() === 'error') {
              const txt = msg.text();
              if (!txt.includes('Failed to load resource') && !txt.includes('ERR_FAILED')) {
                consoleErrors.push(txt);
              }
            }
          });

          await attachApiMocks(page, routeSpec.auth);
          await page.goto(`${baseUrl}/${routeSpec.hash}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
          await page.waitForTimeout(900);

          // If testing Prep Plan Focus Study Reader, open the Mimas UI <mi-drawer> and inspect it too!
          if (routeSpec.openDrawer) {
            const openBtn = page.locator('button:has-text("Open Focus Study Reader"), button:has-text("Generate & Open 60-Min Session"), button:has-text("Start 60-Min Session"), button:has-text("Resume Page"), button:has-text("Review Lesson Notes")').first();
            if (await openBtn.count()) {
              await openBtn.click();
              await page.waitForTimeout(550);
            }
          }

          const metrics = await page.evaluate(() => {
            const docEl = document.documentElement;
            const overflowPx = Math.round(docEl.scrollWidth - window.innerWidth);
            const miMode = docEl.getAttribute('data-mi-mode');
            const bgToken = getComputedStyle(docEl).getPropertyValue('--background').trim().toLowerCase();

            // Detect visible blank/unlabeled buttons (catches Screenshot 2 ghost button class of bugs)
            const blankButtons = [];
            for (const btn of document.querySelectorAll('button')) {
              const rect = btn.getBoundingClientRect();
              if (rect.width < 4 || rect.height < 4) continue;
              const style = getComputedStyle(btn);
              if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
              const text = (btn.innerText || '').trim();
              const aria = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').trim();
              const hasIcon = !!btn.querySelector('.material-icons, svg, img, i');
              if (!text && !aria && !hasIcon) {
                blankButtons.push({ cls: btn.className, w: Math.round(rect.width), h: Math.round(rect.height) });
              }
            }

            // On mobile (<=430px), detect visible text inputs smaller than 16px (triggers iOS Safari auto-zoom)
            const smallMobileInputs = [];
            if (window.innerWidth <= 430) {
              const inputSelector = [
                'input:not([type])',
                'input[type="text"]',
                'input[type="email"]',
                'input[type="password"]',
                'input[type="search"]',
                'input[type="tel"]',
                'input[type="url"]',
                'input[type="number"]',
                'textarea',
                'select',
              ].join(', ');
              for (const inp of document.querySelectorAll(inputSelector)) {
                const rect = inp.getBoundingClientRect();
                if (rect.width < 20 || rect.height < 16) continue;
                const style = getComputedStyle(inp);
                if (style.visibility === 'hidden' || style.display === 'none') continue;
                const fontPx = parseFloat(style.fontSize || '16');
                if (fontPx < 15.5) {
                  smallMobileInputs.push({ placeholder: inp.getAttribute('placeholder') || inp.id || inp.className, fontPx });
                }
              }
            }

            const dialogEl = document.querySelector('mi-dialog');
            const hasMiDialogOpen = Boolean(
              dialogEl && (dialogEl.open || dialogEl.hasAttribute('open')) && document.querySelector('.pp-drawer-body')
            );
            return {
              overflowPx,
              miMode,
              bgToken,
              blankButtons,
              smallMobileInputs,
              hasMiSelect: !!document.querySelector('mi-select'),
              hasMiHoverCard: !!document.querySelector('mi-hover-card'),
              hasMiDialogOpen,
            };
          });

          const tag = `[${vp.name} ${vp.width}px | ${theme.toUpperCase()} | ${routeSpec.label}]`;
          if (pageErrors.length) findings.push(`${tag} PAGE_ERROR: ${pageErrors.join(' ; ')}`);
          if (consoleErrors.length) findings.push(`${tag} CONSOLE_ERROR: ${consoleErrors.join(' ; ')}`);
          if (metrics.overflowPx > 1) findings.push(`${tag} HORIZONTAL_OVERFLOW: +${metrics.overflowPx}px`);
          if (metrics.blankButtons.length) findings.push(`${tag} BLANK_BUTTONS: ${JSON.stringify(metrics.blankButtons)}`);
          if (metrics.miMode !== theme) findings.push(`${tag} THEME_SYNC_MISMATCH: expected data-mi-mode="${theme}", got "${metrics.miMode}"`);
          if (theme === 'dark' && metrics.bgToken !== '#0b1210') findings.push(`${tag} DARK_BG_TOKEN: expected #0b1210, got "${metrics.bgToken}"`);
          if (metrics.smallMobileInputs.length) findings.push(`${tag} IOS_ZOOM_INPUT(<16px): ${JSON.stringify(metrics.smallMobileInputs)}`);
          if (routeSpec.expectMiSelect && !metrics.hasMiSelect) findings.push(`${tag} MIMAS_SELECT_MISSING: expected <mi-select> in DOM`);
          if (routeSpec.expectMiHoverCard && !metrics.hasMiHoverCard) findings.push(`${tag} MIMAS_HOVER_CARD_MISSING: expected <mi-hover-card> in DOM`);
          if (routeSpec.expectMiDialogOpen && !metrics.hasMiDialogOpen) findings.push(`${tag} MIMAS_DIALOG_NOT_OPEN: expected <mi-dialog open> in DOM`);

          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\nPlaywright CSS Torture Audit complete: ${totalChecks} route×viewport×theme checks.`);
  if (findings.length === 0) {
    console.log('ALL CHECKS PASSED (0 errors, 0 horizontal overflow, 0 blank buttons, 0 iOS input zoom issues, 100% theme sync).');
    process.exit(0);
  } else {
    console.log(`FOUND ${findings.length} ISSUE(S):`);
    for (const f of findings) console.log(' - ' + f);
    process.exit(1);
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});
