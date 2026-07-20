#!/usr/bin/env node

import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';

const bridgePath = fileURLToPath(new URL('./server.js', import.meta.url));
const bridgeToken = 'test-token-0123456789abcdef0123456789abcdef';

console.log('Starting bridge server...');
const bridge = spawn('node', [bridgePath], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, MCP_BRIDGE_TOKEN: bridgeToken }
});

let bridgeReady = false;
const mcpResponses = [];

bridge.stderr.on('data', (data) => {
  const text = data.toString().trim();
  if (text) console.log('[bridge]', text);
  if (text.includes('listening')) bridgeReady = true;
});

bridge.stdout.on('data', (data) => {
  const text = data.toString().trim();
  if (!text) return;
  console.log('[mcp-out]', text);
  mcpResponses.push(text);
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function runTest() {
  while (!bridgeReady) await sleep(100);
  console.log('\n--- Bridge ready, connecting test extension ---');

  const ws = new WebSocket('ws://localhost:9876');

  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });

  ws.on('message', (raw) => {
    const text = raw.toString();
    let msg;
    try { msg = JSON.parse(text); } catch { return; }

    if (msg.__bridge === 'registered') {
      console.log('[ext] Registered OK');
      return;
    }
    if (msg.__bridge) return;

    console.log('[ext] MCP request:', msg.method, 'id=' + msg.id);

    let result;
    if (msg.method === 'initialize') {
      result = {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'hwc-growth-mcp', version: '1.0.0' }
      };
    } else if (msg.method === 'tools/list') {
      result = {
        tools: [
          { name: 'hwc_sign', description: '签到', inputSchema: { type: 'object', properties: {} } },
          { name: 'hwc_get_points', description: '查询积分', inputSchema: { type: 'object', properties: {} } }
        ]
      };
    } else if (msg.method === 'tools/call') {
      result = {
        content: [{ type: 'text', text: JSON.stringify({ success: true, data: { points: 495, message: '签到成功' } }) }]
      };
    } else {
      result = { error: { code: -32601, message: 'Method not found' } };
    }

    ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
  });

  ws.send(JSON.stringify({ __bridge: 'register', role: 'extension', token: bridgeToken }));
  await sleep(500);

  console.log('\n--- Test 1: initialize ---');
  bridge.stdin.write(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, clientInfo: { name: 'test', version: '1.0.0' } }
  }) + '\n');
  await sleep(500);

  console.log('--- Test 2: tools/list ---');
  bridge.stdin.write(JSON.stringify({
    jsonrpc: '2.0', id: 2, method: 'tools/list', params: {}
  }) + '\n');
  await sleep(500);

  console.log('--- Test 3: tools/call hwc_sign ---');
  bridge.stdin.write(JSON.stringify({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'hwc_sign', arguments: {} }
  }) + '\n');
  await sleep(1000);

  ws.close();
  bridge.kill();

  console.log('\n=== Results ===');
  console.log('Responses:', mcpResponses.length);
  let allOk = true;
  for (const r of mcpResponses) {
    try {
      const p = JSON.parse(r);
      const ok = p.result && !p.error;
      console.log(`  id=${p.id}: ${ok ? 'OK' : 'FAIL'}`);
      if (!ok) allOk = false;
    } catch {
      console.log('  (bad JSON)');
      allOk = false;
    }
  }

  if (allOk && mcpResponses.length === 3) {
    console.log('\nPASS: All 3 MCP requests succeeded');
    process.exit(0);
  } else {
    console.log('\nFAIL: Expected 3 OK responses, got', mcpResponses.length);
    process.exit(1);
  }
}

runTest().catch(err => {
  console.error('Test failed:', err.message);
  bridge.kill();
  process.exit(1);
});

setTimeout(() => { console.error('Timeout!'); bridge.kill(); process.exit(1); }, 15000);
