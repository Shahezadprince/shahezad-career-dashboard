/** Small dependency-free helpers shared by the dashboard and the tests. */

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape untrusted feed text before it is placed in an HTML template. */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** Return a normalised https URL, or an empty string when the value is unsafe. */
export function safeHttpsUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return '';
    if (!url.hostname || !url.hostname.includes('.')) return '';
    return url.href;
  } catch {
    return '';
  }
}

export function hostOf(value) {
  const url = safeHttpsUrl(value);
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export function hostMatches(host, suffixes) {
  if (!host) return false;
  return suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** URL identity used for de-duplication: https, no fragment, no tracking params. */
export function canonicalUrl(value) {
  const url = safeHttpsUrl(value);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const drop = [];
    parsed.searchParams.forEach((_value, key) => {
      if (/^(utm_|gclid$|fbclid$|mc_cid$|mc_eid$|ref$|refid$|src$|source$|trk$|trackingid$|rss$)/i.test(key)) {
        drop.push(key);
      }
    });
    drop.forEach((key) => parsed.searchParams.delete(key));
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    const normalized = parsed.href.replace(/\/+$/, '');
    return normalized.toLowerCase();
  } catch {
    return '';
  }
}

/** Stable, short, non-cryptographic id (FNV-1a) for a string. */
export function hashId(value) {
  const text = String(value ?? '');
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function toIso(value) {
  const date = parseDate(value);
  return date ? date.toISOString() : null;
}

export function daysBetween(later, earlier) {
  if (!later || !earlier) return null;
  const delta = new Date(later).getTime() - new Date(earlier).getTime();
  if (Number.isNaN(delta)) return null;
  return Math.floor(delta / 86_400_000);
}

export function formatDate(value, options = {}) {
  const date = parseDate(value);
  if (!date) return 'Not verified';
  return date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...options,
  });
}

export function formatDateTime(value) {
  const date = parseDate(value);
  if (!date) return 'Unknown';
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function relativeTime(value, now = new Date()) {
  const date = parseDate(value);
  if (!date) return 'unknown';
  const diffMs = new Date(now).getTime() - date.getTime();
  const future = diffMs < 0;
  const abs = Math.abs(diffMs);
  const minutes = Math.round(abs / 60_000);
  const hours = Math.round(abs / 3_600_000);
  const days = Math.round(abs / 86_400_000);
  let text;
  if (minutes < 1) text = 'just now';
  else if (minutes < 60) text = `${minutes} min`;
  else if (hours < 24) text = `${hours} h`;
  else if (days < 45) text = `${days} d`;
  else text = `${Math.round(days / 30)} mo`;
  if (text === 'just now') return text;
  return future ? `in ${text}` : `${text} ago`;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) ? number : null;
}

/**
 * Read an INR LPA figure out of an evidence string such as
 * "₹8–10 LPA (employer posting)" or "Not disclosed / unverified".
 */
export function parseSalaryLpa(text) {
  const raw = String(text ?? '').trim();
  const result = { disclosed: false, min: null, max: null, currency: 'INR', raw };
  if (!raw) return result;
  const lower = raw.toLowerCase();
  const unknown = /(not disclosed|undisclosed|unverified|not mentioned|unknown|n\/a|competitive|negotiable)/.test(lower);
  const lpaMatches = [...lower.matchAll(/(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|lacs?)/g)].map((m) => Number(m[1]));
  const rangeMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|lacs?)/);
  if (rangeMatch) {
    const low = Number(rangeMatch[1]);
    const high = Number(rangeMatch[2]);
    result.min = Math.min(low, high);
    result.max = Math.max(low, high);
    result.disclosed = !unknown;
    return result;
  }
  if (lpaMatches.length) {
    result.min = Math.min(...lpaMatches);
    result.max = Math.max(...lpaMatches);
    result.disclosed = !unknown;
    return result;
  }
  // Monthly INR figures, e.g. "₹45,000 per month".
  const monthly = [...raw.matchAll(/(?:₹|rs\.?|inr)\s*([\d,]{4,9})\s*(?:per month|\/month|pm|monthly)/gi)]
    .map((m) => Number(m[1].replace(/,/g, '')));
  if (monthly.length) {
    const annualLpa = Math.max(...monthly) * 12 / 100_000;
    result.min = Number(annualLpa.toFixed(2));
    result.max = result.min;
    result.disclosed = !unknown;
    result.currency = 'INR';
  }
  return result;
}

export function unique(values) {
  return [...new Set(values)];
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function debounce(fn, wait = 250) {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/** localStorage wrapper that degrades to memory instead of throwing. */
export function createSafeStorage(scope = globalThis) {
  const memory = new Map();
  let persistent = true;
  try {
    const probe = '__career_os_probe__';
    scope.localStorage.setItem(probe, '1');
    scope.localStorage.removeItem(probe);
  } catch {
    persistent = false;
  }
  return {
    get persistent() {
      return persistent;
    },
    getItem(key) {
      if (persistent) {
        try {
          return scope.localStorage.getItem(key);
        } catch {
          persistent = false;
        }
      }
      return memory.has(key) ? memory.get(key) : null;
    },
    setItem(key, value) {
      if (persistent) {
        try {
          scope.localStorage.setItem(key, value);
          return true;
        } catch {
          persistent = false;
        }
      }
      memory.set(key, value);
      return false;
    },
    removeItem(key) {
      memory.delete(key);
      if (persistent) {
        try {
          scope.localStorage.removeItem(key);
        } catch {
          persistent = false;
        }
      }
    },
  };
}

export function downloadFile(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
