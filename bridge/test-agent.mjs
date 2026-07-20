#!/usr/bin/env node
/**
 * 端到端测试: Bridge + 模拟Extension + Agent客户端
 * 验证完整自动签到流程: 查状态 → 签到 → 查积分 → 查任务
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import WebSocket from "ws";

const bridgeScript = new URL("server.js", import.meta.url).pathname.replace(/^\//, '');
const bridgeToken = "test-token-0123456789abcdef0123456789abcdef";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✅ ${msg}`); }
  else { failed++; console.log(`  ❌ ${msg}`); }
}

function startBridge() {
  return new Promise((resolve, reject) => {
    const bridge = spawn(process.execPath, [bridgeScript], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, MCP_BRIDGE_TOKEN: bridgeToken },
    });
    bridge.stderr.on("data", (d) => {
      const t = d.toString().trim();
      if (t.includes("listening")) resolve(bridge);
    });
    bridge.on("error", reject);
    setTimeout(() => reject(new Error("Bridge startup timeout")), 5000);
  });
}

function startMockExtension() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket("ws://localhost:9876");
    const handlers = {
      initialize: (msg) => ({
        jsonrpc: "2.0", id: msg.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "hwc-growth-mcp", version: "1.0.0" },
        },
      }),
      "tools/list": (msg) => ({
        jsonrpc: "2.0", id: msg.id,
        result: {
          tools: [
            { name: "hwc_sign", description: "签到", inputSchema: { type: "object", properties: {} } },
            { name: "hwc_get_sign_status", description: "签到状态", inputSchema: { type: "object", properties: {} } },
            { name: "hwc_get_points", description: "积分", inputSchema: { type: "object", properties: {} } },
            { name: "hwc_get_tasks", description: "任务", inputSchema: { type: "object", properties: {} } },
          ],
        },
      }),
      "tools/call": (msg) => {
        const { name } = msg.params;
        let data;
        if (name === "hwc_get_sign_status") {
          data = { success: true, data: { signed: false, points: 490, continuousDays: 2 } };
        } else if (name === "hwc_sign") {
          data = { success: true, data: { points: 5, continuousDays: 3, message: "签到成功" } };
        } else if (name === "hwc_get_points") {
          data = { success: true, data: { points: 495, totalEarned: 500, totalUsed: 5 } };
        } else if (name === "hwc_get_tasks") {
          data = { success: true, data: { tasks: [{ task_id: "T_CODEARTS_QA", title: "智能问答", points: 30 }], total: 1 } };
        } else {
          data = { success: false, error: `Unknown tool: ${name}` };
        }
        return {
          jsonrpc: "2.0", id: msg.id,
          result: { content: [{ type: "text", text: JSON.stringify(data) }] },
        };
      },
    };

    ws.on("open", () => {
      ws.send(JSON.stringify({ __bridge: "register", role: "extension", token: bridgeToken }));
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.__bridge) return;
      const handler = handlers[msg.method];
      if (handler) ws.send(JSON.stringify(handler(msg)));
    });

    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
  });
}

function createMcpClient(bridge) {
  let nextId = 1;
  const pending = new Map();
  const rl = createInterface({ input: bridge.stdout });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.id != null && pending.has(msg.id)) {
      pending.get(msg.id).resolve(msg);
      pending.delete(msg.id);
    }
  });
  function call(method, params = {}) {
    const id = nextId++;
    bridge.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => { pending.delete(id); reject(new Error(`Timeout id=${id}`)); }, 10000);
    });
  }
  return { call };
}

async function main() {
  console.log("=== 端到端测试: Agent 自动签到流程 ===\n");

  console.log("1. 启动 Bridge...");
  const bridge = await startBridge();
  console.log("   Bridge 已启动");

  console.log("2. 连接模拟 Extension...");
  const ext = await startMockExtension();
  console.log("   Extension 已注册");
  await sleep(500);

  console.log("3. 创建 MCP 客户端...");
  const client = createMcpClient(bridge);

  console.log("\n4. 测试 initialize...");
  const init = await client.call("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: { tools: {} },
    clientInfo: { name: "test-agent", version: "1.0.0" },
  });
  assert(init.result?.serverInfo?.name === "hwc-growth-mcp", "initialize 返回正确 serverInfo");

  console.log("5. 测试 tools/list...");
  const list = await client.call("tools/list");
  assert(list.result?.tools?.length === 4, `tools/list 返回 4 个工具`);

  console.log("6. 测试 hwc_get_sign_status (未签到)...");
  const status = await client.call("tools/call", { name: "hwc_get_sign_status" });
  const statusData = JSON.parse(status.result.content[0].text);
  assert(statusData.success === true, "签到状态查询成功");
  assert(statusData.data.signed === false, "状态为未签到");

  console.log("7. 测试 hwc_sign (执行签到)...");
  const sign = await client.call("tools/call", { name: "hwc_sign" });
  const signData = JSON.parse(sign.result.content[0].text);
  assert(signData.success === true, "签到成功");
  assert(signData.data.points === 5, "获得 5 积分");

  console.log("8. 测试 hwc_get_points (验证积分)...");
  const points = await client.call("tools/call", { name: "hwc_get_points" });
  const pointsData = JSON.parse(points.result.content[0].text);
  assert(pointsData.success === true, "积分查询成功");
  assert(pointsData.data.points === 495, "积分为 495");

  console.log("9. 测试 hwc_get_tasks (待完成任务)...");
  const tasks = await client.call("tools/call", { name: "hwc_get_tasks", arguments: { status: "pending" } });
  const tasksData = JSON.parse(tasks.result.content[0].text);
  assert(tasksData.success === true, "任务查询成功");
  assert(tasksData.data.total === 1, "1 个待完成任务");

  console.log("\n=== 测试结果 ===");
  console.log(`通过: ${passed}  失败: ${failed}`);

  ext.close();
  bridge.kill();

  if (failed > 0) {
    console.log("\n❌ 有失败项");
    process.exit(1);
  } else {
    console.log("\n✅ 全部通过 — Agent 自动签到流程完整可用");
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("测试失败:", err.message);
  process.exit(1);
});
