#!/usr/bin/env node

import { timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number.parseInt(process.env.MCP_BRIDGE_PORT || '9876', 10);
const HOST = '127.0.0.1';
const BRIDGE_TOKEN = process.env.MCP_BRIDGE_TOKEN?.trim() || '';

const log = (message) => process.stderr.write(`[bridge] ${message}\n`);

if (BRIDGE_TOKEN.length < 32) {
  log('MCP_BRIDGE_TOKEN must contain at least 32 characters. Configure the same token in the extension options.');
  process.exit(1);
}

function tokenMatches(candidate) {
  if (typeof candidate !== 'string') return false;
  const expected = Buffer.from(BRIDGE_TOKEN);
  const received = Buffer.from(candidate);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

const wss = new WebSocketServer({ port: PORT, host: HOST });
let extensionWs = null;
let hasStdin = !process.stdin.isTTY;
let stdinBuffer = '';
const pendingQueue = [];
const pendingRequestIds = new Set();

function reject(ws, reason) {
  log(`Rejected WebSocket peer: ${reason}`);
  ws.send(JSON.stringify({ __bridge: 'registered', ok: false, error: reason }));
  ws.close(1008, reason);
}

function registerExtension(ws, message) {
  if (!tokenMatches(message.token)) {
    reject(ws, 'authentication failed');
    return;
  }
  if (extensionWs && extensionWs.readyState === WebSocket.OPEN && extensionWs !== ws) {
    reject(ws, 'extension already registered');
    return;
  }

  ws.bridgeRole = 'extension';
  extensionWs = ws;
  ws.send(JSON.stringify({ __bridge: 'registered', ok: true }));
  log('Authenticated extension registered');

  while (pendingQueue.length > 0 && extensionWs?.readyState === WebSocket.OPEN) {
    extensionWs.send(pendingQueue.shift());
  }
}

function handleExtensionMessage(ws, message, text) {
  if (ws !== extensionWs || ws.bridgeRole !== 'extension') {
    reject(ws, 'register as the extension before sending messages');
    return;
  }
  if (message.__bridge === 'ping') {
    ws.send(JSON.stringify({ __bridge: 'pong' }));
    return;
  }
  if (message.__bridge) return;

  if (message.jsonrpc !== '2.0' || message.id == null || !pendingRequestIds.has(message.id)) {
    log('Dropped extension message without a matching pending request');
    return;
  }

  pendingRequestIds.delete(message.id);
  if (hasStdin && process.stdout.writable) process.stdout.write(text + '\n');
}

wss.on('connection', (ws, request) => {
  log(`New loopback WebSocket connection from ${request.socket.remoteAddress}`);

  ws.on('message', (raw) => {
    const text = raw.toString();
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      reject(ws, 'JSON messages are required');
      return;
    }

    if (message.__bridge === 'register' && message.role === 'extension') {
      registerExtension(ws, message);
      return;
    }
    if (message.__bridge === 'register') {
      reject(ws, 'unsupported bridge role');
      return;
    }
    handleExtensionMessage(ws, message, text);
  });

  ws.on('close', () => {
    if (ws === extensionWs) {
      extensionWs = null;
      log('Extension disconnected');
    }
  });
  ws.on('error', (error) => log(`WebSocket error: ${error.message}`));
});

wss.on('error', (error) => log(`Server error: ${error.message}`));
wss.on('listening', () => log(`WebSocket server listening on ws://${HOST}:${PORT}`));

if (hasStdin) {
  log('stdio mode enabled');
  process.stdin.on('data', (chunk) => {
    stdinBuffer += chunk.toString();
    let newlineIndex;
    while ((newlineIndex = stdinBuffer.indexOf('\n')) !== -1) {
      const line = stdinBuffer.slice(0, newlineIndex).trim();
      stdinBuffer = stdinBuffer.slice(newlineIndex + 1);
      if (line) forwardToExtension(line);
    }
  });
  process.stdin.on('end', () => {
    hasStdin = false;
    log('stdin ended');
  });
}

function forwardToExtension(line) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    log('Dropped non-JSON stdio input');
    return;
  }
  if (request.jsonrpc !== '2.0') {
    log('Dropped invalid JSON-RPC stdio input');
    return;
  }
  if (request.id != null) pendingRequestIds.add(request.id);

  if (extensionWs?.readyState === WebSocket.OPEN) {
    extensionWs.send(line);
  } else {
    log('Extension not connected, queuing request');
    pendingQueue.push(line);
  }
}

function shutdown(signal) {
  log(`${signal} received`);
  wss.close(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
