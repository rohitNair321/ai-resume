const GENERIC_JD_HEADINGS = new Set([
  'about the job', 'about this job', 'about the role', 'about this role',
  'job description', 'position description', 'role description',
  'position overview', 'role overview', 'job overview', 'overview',
  'job summary', 'role summary', 'position summary', 'summary',
  'description', 'company overview', 'about us', 'who we are',
  'the role', 'the opportunity', 'job details', 'introduction',
  "what you'll do", 'what you will do', 'responsibilities',
  'key responsibilities', 'requirements', 'qualifications',
]);

const PROSE_SENTENCE_PREFIX = /^(?:we\s+are|our\s+team|join\s+us|you\s+will|in\s+this\s+role|as\s+a\s+|we're\s+)/i;

function cleanHeading(raw?: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(/[:\-–—]+$/, '').trim();
  if (normalized.length < 3) return null;
  if (GENERIC_JD_HEADINGS.has(normalized.toLowerCase())) return null;
  return normalized;
}

function truncateHeading(value: string, maxLen: number): string {
  return value.length > maxLen ? `${value.slice(0, maxLen - 1).trimEnd()}…` : value;
}

/**
 * Extracts a crisp, human-readable job/role title from a pasted JD or inferredRole:
 * - Pass 0: prefers explicit inferredRole when non-boilerplate.
 * - Pass 1: scans for explicit `Job Title:` / `Role:` / `Position:` labels first.
 * - Pass 2: picks the first concise non-boilerplate heading line (skipping LinkedIn
 *   `"About the job"` headers and long prose intro paragraphs).
 */
export function extractSmartJdTitle(
  jobDescription?: string | null,
  preferredRole?: string | null,
  maxLength = 56,
): string | null {
  const cleanPreferred = cleanHeading(preferredRole);
  if (cleanPreferred) return truncateHeading(cleanPreferred, maxLength);

  if (!jobDescription?.trim()) return null;

  const lines = jobDescription
    .split(/\r?\n/)
    .map(l => l.replace(/^[#*\-•–—\s]+/, '').trim())
    .filter(l => l.length >= 3);

  // Pass 1: Explicit labeled title anywhere near the top of the JD
  for (const line of lines.slice(0, 15)) {
    const labeled = line.match(/^(?:job\s*title|role|position|title)\s*[:\-–]\s*(.+)$/i);
    if (labeled) {
      const candidate = cleanHeading(labeled[1]);
      if (candidate) return truncateHeading(candidate, maxLength);
    }
  }

  // Pass 2: First concise heading-like line (skip generic headers & long prose sentences)
  for (const line of lines.slice(0, 12)) {
    if (line.length > 85 || PROSE_SENTENCE_PREFIX.test(line)) continue;
    const candidate = cleanHeading(line);
    if (candidate) return truncateHeading(candidate, maxLength);
  }

  // Pass 3: Fallback to any non-boilerplate line
  for (const line of lines.slice(0, 6)) {
    const candidate = cleanHeading(line);
    if (candidate) return truncateHeading(candidate, maxLength);
  }

  return null;
}
