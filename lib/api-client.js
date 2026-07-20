import { csrfManager } from './csrf-manager.js';
import { apiLog } from './debug-log.js';

const BASE_URL = 'https://devdata.huaweicloud.com';
const HDC_PREFIX = '/rest/developer/fwdu';

class ApiClient {
  constructor() {
    this.baseUrl = BASE_URL;
    this.accountName = null;
  }

  async request(method, path, data = null, _retry = 0) {
    const url = this.baseUrl + HDC_PREFIX + path;
    const csrfToken = await csrfManager.getToken();

    const headers = {
      'Content-Type': 'application/json',
      'csrf': csrfToken,
      'Referer': 'https://developer.huaweicloud.com/',
      'Origin': 'https://developer.huaweicloud.com'
    };

    const options = {
      method,
      headers,
      credentials: 'include'
    };

    if (data && method !== 'GET') {
      options.body = JSON.stringify(data);
    }

    apiLog(method, url, { phase: 'request' });

    let response;
    try {
      response = await fetch(url, options);
    } catch (fetchErr) {
      apiLog(method, url, { error: `fetch throw: ${fetchErr.message}` });
      throw fetchErr;
    }

    const responseData = await response.text();

    let respParsed;
    try {
      respParsed = JSON.parse(responseData);
    } catch {
      respParsed = null;
    }

    apiLog(method, url, {
      status: response.status,
      phase: 'response'
    });

    if (response.status === 403 && responseData === 'not login') {
      throw new Error('SESSION_EXPIRED');
    }

    if (response.status === 403 && responseData.toLowerCase().includes('csrf')) {
      if (_retry >= 2) {
        throw new Error('CSRF refresh failed after retries');
      }
      console.log('[API] CSRF expired, refreshing and retrying...');
      csrfManager.clear();
      return this.request(method, path, data, _retry + 1);
    }

    if (respParsed !== null) {
      return respParsed;
    }
    return responseData;
  }

  async get(path) {
    return this.request('GET', path);
  }

  async post(path, data = null) {
    return this.request('POST', path, data);
  }

  async getAccountName() {
    if (this.accountName) {
      return this.accountName;
    }

    try {
      const stored = await chrome.storage?.local?.get('accountName');
      if (stored?.accountName) {
        this.accountName = stored.accountName;
        console.debug('[API] accountName loaded from extension storage');
        return this.accountName;
      }
    } catch {}

    try {
      console.log('[API] Fetching account name from user info API...');
      const result = await this.get('/rest/developer/user/hdcommunitysoservice/v1/growth/user-info');
      const name = result.accountName || result.account_name || result.userName || result.name || result.data?.accountName;
      if (name) {
        this.accountName = name;
        try { await chrome.storage?.local?.set({ accountName: name }); } catch {}
        return name;
      }
    } catch (e) {
      console.log('[API] user-info fetch failed:', e.message);
    }

    return null;
  }
}

export const apiClient = new ApiClient();
