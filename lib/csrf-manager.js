import { apiLog } from './debug-log.js';

class CsrfManager {
  constructor() {
    this.token = null;
    this.expiresAt = 0;
    this.fetchPromise = null;
  }

  async getToken() {
    const now = Date.now();
    if (this.token && now < this.expiresAt - 5 * 60 * 1000) {
      console.debug('[CSRF] Using cached token');
      return this.token;
    }

    if (this.fetchPromise) {
      console.log('[CSRF] Fetch already in progress, waiting...');
      return this.fetchPromise;
    }

    console.log('[CSRF] Token expired or missing, fetching new token...');
    this.fetchPromise = this._fetchToken();
    return this.fetchPromise;
  }

  async _fetchToken() {
    const csrfUrl = 'https://developer.huaweicloud.com/api/get-ainfo';
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      apiLog('GET', csrfUrl, { purpose: 'CSRF token fetch' });

      const response = await fetch(csrfUrl, {
        credentials: 'include',
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      apiLog('GET', csrfUrl, {
        status: response.status,
        phase: 'response'
      });

      if (!response.ok) {
        throw new Error(`CSRF fetch failed: HTTP ${response.status}`);
      }

      const csrfToken = response.headers.get('csrf');
      if (!csrfToken) {
        throw new Error('No CSRF token in response headers');
      }

      this.token = csrfToken;
      this.expiresAt = Date.now() + 15 * 60 * 1000;
      console.debug('[CSRF] Token acquired; expires in 15min');

      return this.token;
    } catch (error) {
      console.error('[CSRF] Failed to fetch:', error.message);
      apiLog('GET', csrfUrl, { error: error.message });
      throw error;
    } finally {
      this.fetchPromise = null;
    }
  }

  clear() {
    console.log('[CSRF] Token cleared (will re-fetch on next request)');
    this.token = null;
    this.expiresAt = 0;
  }
}

export const csrfManager = new CsrfManager();
