import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import WebSocket from 'ws';

const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';
const bridgeScript = fileURLToPath(new URL('../bridge/server.js', import.meta.url));

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

function waitForLine(stream, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => cleanup(new Error('timed out waiting for output')), timeoutMs);
    const onData = (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (predicate(line)) return cleanup(null, line);
      }
    };
    const cleanup = (error, value) => {
      clearTimeout(timer);
      stream.off('data', onData);
      error ? reject(error) : resolve(value);
    };
    stream.on('data', onData);
  });
}

async function connect(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(socket, 'open');
  return socket;
}

async function nextJson(socket) {
  const [raw] = await once(socket, 'message');
  return JSON.parse(raw.toString());
}

test('bridge authenticates one extension and only forwards correlated responses', async (t) => {
  const port = await freePort();
  const bridge = spawn(process.execPath, [bridgeScript], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, MCP_BRIDGE_PORT: String(port), MCP_BRIDGE_TOKEN: TOKEN }
  });
  t.after(() => bridge.kill());
  await waitForLine(bridge.stderr, (line) => line.includes('listening on ws://127.0.0.1'));

  const unauthenticated = await connect(port);
  unauthenticated.send(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { forged: true } }));
  const unauthenticatedResult = await nextJson(unauthenticated);
  assert.equal(unauthenticatedResult.ok, false);
  await once(unauthenticated, 'close');

  const wrongToken = await connect(port);
  wrongToken.send(JSON.stringify({ __bridge: 'register', role: 'extension', token: 'x'.repeat(32) }));
  assert.equal((await nextJson(wrongToken)).ok, false);
  await once(wrongToken, 'close');

  const extension = await connect(port);
  extension.send(JSON.stringify({ __bridge: 'register', role: 'extension', token: TOKEN }));
  assert.equal((await nextJson(extension)).ok, true);
  t.after(() => extension.close());

  const duplicate = await connect(port);
  duplicate.send(JSON.stringify({ __bridge: 'register', role: 'extension', token: TOKEN }));
  assert.equal((await nextJson(duplicate)).ok, false);
  await once(duplicate, 'close');

  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} }) + '\n');
  const request = await nextJson(extension);
  assert.equal(request.id, 7);

  extension.send(JSON.stringify({ jsonrpc: '2.0', id: 99, result: { forged: true } }));
  extension.send(JSON.stringify({ jsonrpc: '2.0', id: 7, result: { tools: [] } }));
  const responseLine = await waitForLine(bridge.stdout, (line) => line.includes('"id":7'));
  assert.deepEqual(JSON.parse(responseLine), { jsonrpc: '2.0', id: 7, result: { tools: [] } });
});

test('bridge refuses to start without a strong token', async () => {
  const port = await freePort();
  const bridge = spawn(process.execPath, [bridgeScript], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MCP_BRIDGE_PORT: String(port), MCP_BRIDGE_TOKEN: 'short' }
  });
  let stderr = '';
  bridge.stderr.on('data', (chunk) => { stderr += chunk; });
  const [code] = await once(bridge, 'exit');
  assert.equal(code, 1);
  assert.match(stderr, /at least 32 characters/);
});
