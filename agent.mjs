#!/usr/bin/env node
/**
 * HWC Growth Center MCP Agent — 自动签到执行器
 *
 * 流程:
 *   1. 启动 Bridge (Node.js stdio ↔ WebSocket 中继)
 *   2. 通过 MCP 协议与 Chrome 扩展通信
 *   3. 查签到状态 → 若未签到则签到 → 查积分验证
 *
 * 用法:
 *   node agent.mjs                  # 完整自动签到流程
 *   node agent.mjs --status-only    # 仅查询状态，不执行签到
 *   node agent.mjs --tasks          # 查询待完成任务列表
 *   node agent.mjs --points         # 仅查询积分
 *   node agent.mjs --verbose        # 打印原始JSON-RPC通信
 */

import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const __dirname = dirname(fileURLToPath(import.meta.url));
const bridgeScript = join(__dirname, "bridge", "server.js");

const args = process.argv.slice(2);
const statusOnly = args.includes("--status-only");
const tasksOnly = args.includes("--tasks");
const pointsOnly = args.includes("--points");
const verbose = args.includes("--verbose");
const accountNameArg = args.find((a) => a.startsWith("--account="))?.split("=")[1];

function log(emoji, msg) {
  console.log(`${emoji}  ${msg}`);
}

function printDebug(data) {
  if (!verbose) return;
  if (!data?._debug?.apiLogs?.length) return;
  console.log("\n   ┌─ API 调用日志 ─────────────────────────────────────────────");
  for (const entry of data._debug.apiLogs) {
    const shortUrl = entry.url.length > 80 ? entry.url.slice(0, 77) + "..." : entry.url;
    if (entry.requestHeaders || entry.requestBody !== undefined) {
      console.log(`   │ [${entry.time}]`);
      console.log(`   │ >>> ${entry.method} ${shortUrl}`);
      if (entry.requestBody !== undefined && entry.requestBody !== null) {
        console.log(`   │ >>> Body: ${JSON.stringify(entry.requestBody)}`);
      }
    }
    if (entry.status != null) {
      console.log(`   │ <<< HTTP ${entry.status}`);
      if (entry.responseHeaders) {
        const hdrs = Object.entries(entry.responseHeaders)
          .map(([k, v]) => `${k}=${typeof v === 'string' ? v.slice(0, 60) : v}`)
          .join(", ");
        console.log(`   │ <<< Headers: ${hdrs}`);
      }
      if (entry.responseRaw != null) {
        const preview = entry.responseRaw.slice(0, 300);
        console.log(`   │ <<< Body: ${preview}${entry.responseRaw.length > 300 ? "..." : ""}`);
      }
    }
    if (entry.error) {
      console.log(`   │ !!! ERROR: ${entry.error}`);
    }
    if (entry.purpose) {
      console.log(`   │     purpose: ${entry.purpose}`);
    }
  }
  console.log("   └────────────────────────────────────────────────────────────\n");
}

function printRaw(data) {
  if (!verbose) return;
  if (!data?.raw) return;
  console.log("   ┌─ API 原始返回 ─────────────────────────────────────────────");
  console.log(`   │ ${JSON.stringify(data.raw, null, 2).split('\n').join('\n   │ ')}`);
  console.log("   └────────────────────────────────────────────────────────────\n");
}

function createMcpClient(bridgeProcess) {
  let nextId = 1;
  const pending = new Map();
  const rl = createInterface({ input: bridgeProcess.stdout });

  rl.on("line", (line) => {
    if (!line.trim()) return;
    if (verbose) console.log("[recv]", line);
    try {
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(msg.error);
        else resolve(msg.result);
      }
    } catch {
      if (verbose) console.log("[recv non-JSON]", line);
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    const request = { jsonrpc: "2.0", id, method, params };
    const json = JSON.stringify(request);
    if (verbose) console.log("[send]", json);
    bridgeProcess.stdin.write(json + "\n");
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject({ code: -1, message: `Timeout waiting for response (id=${id})` });
        }
      }, 30000);
    });
  }

  async function initialize() {
    return send("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      clientInfo: { name: "hwc-grow-agent", version: "1.0.0" },
    });
  }

  async function listTools() {
    return send("tools/list", {});
  }

  async function callTool(name, arguments_ = {}) {
    return send("tools/call", { name, arguments: arguments_ });
  }

  function extractContent(result) {
    if (!result?.content) return null;
    for (const item of result.content) {
      if (item.type === "text") {
        try {
          return JSON.parse(item.text);
        } catch {
          return item.text;
        }
      }
    }
    return null;
  }

  return { send, initialize, listTools, callTool, extractContent };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  log("🚀", "启动 HWC Growth Center MCP Agent");
  if (!process.env.MCP_BRIDGE_TOKEN || process.env.MCP_BRIDGE_TOKEN.length < 32) {
    throw new Error("请先设置至少 32 字符的 MCP_BRIDGE_TOKEN，并在扩展设置页保存相同令牌");
  }

  log("📦", "启动 Bridge...");
  const bridge = spawn(process.execPath, [bridgeScript], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env },
  });

  bridge.stderr.on("data", (data) => {
    const text = data.toString().trim();
    if (text) console.log("[bridge]", text);
  });

  bridge.on("error", (err) => {
    log("❌", `Bridge 启动失败: ${err.message}`);
    process.exit(1);
  });

  await sleep(1000);

  const client = createMcpClient(bridge);

  try {
    log("🔗", "初始化 MCP 连接...");
    const initResult = await client.initialize();
    log("✅", `已连接: ${initResult.serverInfo.name} v${initResult.serverInfo.version}`);

    log("📋", "发现工具...");
    const toolsResult = await client.listTools();
    const toolNames = toolsResult.tools.map((t) => t.name);
    log("📝", `可用工具: ${toolNames.join(", ")}`);

    if (tasksOnly) {
      log("📋", "查询任务列表...");
      const result = await client.callTool("hwc_get_tasks", { status: "all", pageNo: 1, pageSize: 20 });
      const data = client.extractContent(result);
      printDebug(data);
      printRaw(data);
      if (data?.success) {
        log("✅", `任务总数: ${data.data.total}`);
        for (const task of data.data.tasks) {
          const finish = task.is_finish === 1 ? '✓' : '✗';
          console.log(`   ${finish} ${task.title} (+${task.bonus}) [${task.categoryName || task.type}]`);
        }
      } else {
        log("❌", `查询失败: ${data?.error || "未知错误"}`);
      }
      bridge.kill();
      return;
    }

    if (pointsOnly) {
      log("💰", "查询积分...");
      const result = await client.callTool("hwc_get_points");
      const data = client.extractContent(result);
      printDebug(data);
      printRaw(data);
      if (data?.success) {
        log("✅", `当前积分: ${data.data.points}`);
        if (data.data.totalEarned != null) {
          log("📈", `累计获得: ${data.data.totalEarned}  累计消耗: ${data.data.totalUsed}`);
        }
      } else {
        log("❌", `查询失败: ${data?.error || "未知错误"}`);
      }
      bridge.kill();
      return;
    }

    log("🔍", "查询签到状态...");
    const statusResult = await client.callTool("hwc_get_sign_status");
    const statusData = client.extractContent(statusResult);
    printDebug(statusData);
    printRaw(statusData);

    if (!statusData?.success) {
      log("❌", `查询签到状态失败: ${statusData?.error || "未知错误"}`);
      if (statusData?.error?.includes("会话已过期")) {
        log("⚠️", "请在浏览器中重新登录 developer.huaweicloud.com");
      }
      bridge.kill();
      process.exit(1);
    }

    const { signed, points, continuousDays, lastSignTime } = statusData.data;
    log("📊", `签到状态: ${signed ? "今日已签到 ✓" : "今日未签到 ✗"}`);
    if (points != null) log("💰", `当前积分: ${points}`);
    if (continuousDays != null) log("📅", `连续签到: ${continuousDays} 天`);
    if (lastSignTime) log("🕐", `上次签到: ${lastSignTime}`);

    if (statusOnly) {
      bridge.kill();
      return;
    }

    if (signed) {
      log("✅", "今日已签到，无需重复操作");
      log("💰", "查询最新积分...");
      const pointsResult = await client.callTool("hwc_get_points");
      const pointsData = client.extractContent(pointsResult);
      printDebug(pointsData);
      if (pointsData?.success) {
        log("✅", `当前积分: ${pointsData.data.points}`);
      }
      bridge.kill();
      return;
    }

    log("✍️", "执行签到...");
    const signResult = await client.callTool("hwc_sign", accountNameArg ? { accountName: accountNameArg } : {});
    const signData = client.extractContent(signResult);
    printDebug(signData);
    printRaw(signData);

    if (!signData?.success) {
      log("❌", `签到失败: ${signData?.error || "未知错误"}`);
      if (signData?.error_code) log("🏷️", `错误码: ${signData.error_code}`);
      if (signData?.error?.includes("accountName")) {
        log("💡", "请传入账号名: node agent.mjs --account=你的华为云账号名");
      }
      bridge.kill();
      process.exit(1);
    }

    log("🎉", `签到成功! ${signData.data.message || ""}`);
    if (signData.data.points != null) log("💰", `获得积分: ${signData.data.points}`);
    if (signData.data.continuousDays != null) {
      log("📅", `连续签到: ${signData.data.continuousDays} 天`);
    }

    log("💰", "查询最新积分...");
    const pointsResult = await client.callTool("hwc_get_points");
    const pointsData = client.extractContent(pointsResult);
    printDebug(pointsData);
    if (pointsData?.success) {
      log("✅", `当前积分: ${pointsData.data.points}`);
    }

    log("📋", "查询待完成任务...");
    const tasksResult = await client.callTool("hwc_get_tasks", { status: "pending", pageNo: 1, pageSize: 20 });
    const tasksData = client.extractContent(tasksResult);
    if (tasksData?.success && tasksData.data.tasks?.length > 0) {
      log("📝", `待完成任务 (${tasksData.data.total}):`);
      for (const task of tasksData.data.tasks) {
          const title = task.title || task.task_id || "未知";
          const pts = task.bonus || "?";
          const finish = task.is_finish === 1 ? '✓' : '✗';
          console.log(`   ${finish} ${title} (+${pts}) [${task.categoryName || ''}]`);
        }
    } else if (tasksData?.success) {
      log("✅", "无待完成任务");
    }

    log("✅", "自动签到流程完成");
  } catch (err) {
    log("❌", `错误: ${err.message || JSON.stringify(err)}`);
    bridge.kill();
    process.exit(1);
  }

  bridge.kill();
}

main().catch((err) => {
  log("❌", `Fatal: ${err.message}`);
  process.exit(1);
});
