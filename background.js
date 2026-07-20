import { McpProtocol } from './protocol/mcp.js';

console.log('[MCP] background.js v2.0 loaded — CSRF domain=developer.huaweicloud.com');

const mcpProtocol = new McpProtocol();
const BRIDGE_URL = 'ws://127.0.0.1:9876';
const RECONNECT_INTERVAL = 3000;
const PING_INTERVAL = 25000;

let ws = null;
let connected = false;

if (chrome.storage.local.setAccessLevel) {
  chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
}

async function connect() {
  if (connected || (ws && ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const { bridgeToken } = await chrome.storage.local.get('bridgeToken');
  if (!bridgeToken) {
    console.warn('[MCP] Bridge token is not configured. Open the extension options.');
    return;
  }
  try {
    ws = new WebSocket(BRIDGE_URL);
  } catch (e) {
    console.log('[MCP] WebSocket connect failed:', e.message);
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    console.log('[MCP] Connected to bridge');
    connected = true;
    ws.send(JSON.stringify({ __bridge: 'register', role: 'extension', token: bridgeToken }));
  };

  ws.onmessage = async (event) => {
    let text;
    if (typeof event.data === 'string') {
      text = event.data;
    } else if (event.data instanceof ArrayBuffer) {
      text = new TextDecoder().decode(event.data);
    } else if (event.data instanceof Blob) {
      text = await event.data.text();
    } else {
      text = String(event.data);
    }

    let request;
    try {
      request = JSON.parse(text);
    } catch {
      return;
    }

    if (request.__bridge === 'registered' || request.__bridge === 'pong') {
      return;
    }

    if (request.__bridge) {
      return;
    }

    const response = await mcpProtocol.handleRequest(request);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(response);
    }
  };

  ws.onclose = () => {
    console.log('[MCP] Disconnected from bridge');
    connected = false;
    ws = null;
    scheduleReconnect();
  };

  ws.onerror = (error) => {
    console.log('[MCP] WebSocket error:', error.message || 'unknown');
  };
}

function scheduleReconnect() {
  setTimeout(() => {
    if (!connected) {
      connect();
    }
  }, RECONNECT_INTERVAL);
}

let pingTimer = null;
function startPing() {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ __bridge: 'ping' }));
    }
  }, PING_INTERVAL);
}

chrome.runtime.onInstalled.addListener(() => {
  console.log('[HWC Growth MCP] Extension installed');
  connect();
  startPing();
  ensureKeepalive();
});

chrome.runtime.onStartup.addListener(() => {
  console.log('[HWC Growth MCP] Extension startup');
  connect();
  startPing();
  ensureKeepalive();
});

function ensureKeepalive() {
  chrome.alarms.create('keepalive', { periodInMinutes: 0.5 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keepalive') {
    if (!connected) {
      console.log('[MCP] Keepalive: reconnecting...');
      connect();
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message.type === 'store_account_name') {
    const senderUrl = sender.url || '';
    const accountName = typeof message.accountName === 'string' ? message.accountName.trim() : '';
    if (!senderUrl.startsWith('https://developer.huaweicloud.com/grow') || !accountName || accountName.length > 128) {
      sendResponse({ ok: false });
      return false;
    }
    chrome.storage.local.set({ accountName }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === 'bridge_token_updated') {
    ws?.close();
    connected = false;
    ws = null;
    connect();
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === 'mcp_status') {
    sendResponse({ connected, bridgeUrl: BRIDGE_URL });
    return false;
  }
  return false;
});

connect();
startPing();
ensureKeepalive();
