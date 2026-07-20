const logs = [];
const MAX_LOGS = 50;
const SENSITIVE_KEY = /(?:authorization|cookie|csrf|token|secret|password|account(?:_|-)?name|email|body|raw)/i;

function sanitize(value, key = '') {
  if (SENSITIVE_KEY.test(key)) return '[REDACTED]';
  if (typeof value === 'string') return value.length > 200 ? value.slice(0, 200) + '…' : value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [
      entryKey,
      sanitize(entryValue, entryKey)
    ]));
  }
  return value;
}

export function apiLog(method, url, detail) {
  const entry = {
    time: new Date().toISOString(),
    method,
    url,
    ...sanitize(detail),
  };
  logs.push(entry);
  if (logs.length > MAX_LOGS) logs.shift();
  console.debug(`[API] ${method} ${url}`, entry.status ?? entry.error ?? '');
  return entry;
}

export function getApiLogs() {
  return [...logs];
}

export function clearApiLogs() {
  logs.length = 0;
}
