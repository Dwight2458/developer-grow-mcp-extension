#!/usr/bin/env node
/**
 * hwc-grow CLI — 华为云开发者成长中心命令行工具
 *
 * 用法:
 *   hwc-grow sign [--account=NAME]     签到
 *   hwc-grow status                    查询签到状态
 *   hwc-grow points                    查询积分
 *   hwc-grow tasks [--status=STATE]    查询任务列表
 *   hwc-grow agent [--account=NAME]    完整自动签到流程
 *   hwc-grow serve                     启动 MCP Server (stdio)
 *   hwc-grow set-account NAME          设置并持久化账号名
 *
 * 全局选项:
 *   --verbose                          打印 JSON-RPC 原始通信
 *   --help, -h                         显示帮助
 */

import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const __dirname = dirname(fileURLToPath(import.meta.url));
const bridgeScript = join(__dirname, "bridge", "server.js");

const rawArgs = process.argv.slice(2);
const verbose = rawArgs.includes("--verbose") || rawArgs.includes("-v");
const args = rawArgs.filter((a) => !a.startsWith("--verbose") && a !== "-v");
const subcommand = args[0] || "help";

function log(emoji, msg) { console.log(`${emoji}  ${msg}`); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function getArg(name) {
  const flag = `--${name}=`;
  const found = rawArgs.find((a) => a.startsWith(flag));
  return found ? found.slice(flag.length) : null;
}

function printHelp() {
  console.log(`
hwc-grow CLI — 华为云开发者成长中心

命令:
  hwc-grow sign [--account=NAME]       签到
  hwc-grow status                      查询签到状态
  hwc-grow points                      查询积分
  hwc-grow tasks [--status=STATE]      查询任务列表 (all/completed/pending)
  hwc-grow agent [--account=NAME]      完整自动签到流程
  hwc-grow set-account NAME            设置并持久化账号名
  hwc-grow serve                       启动 MCP Server (stdio 模式)
  hwc-grow help                        显示此帮助

选项:
  --account=NAME                       华为云账号名 (首次设置后自动记忆)
  --status=STATE                       任务状态筛选 (all/completed/pending)
  --verbose, -v                        打印详细日志

示例:
  hwc-grow set-account example-account 首次设置账号名
  hwc-grow sign                        签到 (自动读取已存账号名)
  hwc-grow status                      查签到状态
  hwc-grow points                      查积分
  hwc-grow agent                       一键完整流程
`);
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
      if (entry.responseRaw != null) {
        const preview = entry.responseRaw.slice(0, 300);
        console.log(`   │ <<< Body: ${preview}${entry.responseRaw.length > 300 ? "..." : ""}`);
      }
    }
    if (entry.error) console.log(`   │ !!! ERROR: ${entry.error}`);
    if (entry.purpose) console.log(`   │     purpose: ${entry.purpose}`);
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
    } catch {}
  });

  function send(method, params = {}) {
    const id = nextId++;
    const json = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    if (verbose) console.log("[send]", json);
    bridgeProcess.stdin.write(json + "\n");
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject({ code: -1, message: `Timeout (id=${id})` });
        }
      }, 30000);
    });
  }

  async function callTool(name, arguments_ = {}) {
    const result = await send("tools/call", { name, arguments: arguments_ });
    if (!result?.content) return null;
    for (const item of result.content) {
      if (item.type === "text") {
        try { return JSON.parse(item.text); } catch { return item.text; }
      }
    }
    return null;
  }

  return { send, callTool };
}

async function startBridgeAndConnect() {
  if (!process.env.MCP_BRIDGE_TOKEN || process.env.MCP_BRIDGE_TOKEN.length < 32) {
    throw new Error("请先设置至少 32 字符的 MCP_BRIDGE_TOKEN，并在扩展设置页保存相同令牌");
  }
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

  await sleep(1500);

  const client = createMcpClient(bridge);

  await client.send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: { tools: {} },
    clientInfo: { name: "hwc-grow-cli", version: "1.0.0" },
  });

  return { bridge, client };
}

function cleanup(bridge) {
  if (bridge) bridge.kill();
}

async function cmdSign() {
  const accountName = getArg("account");
  log("✍️", "执行签到...");
  const { bridge, client } = await startBridgeAndConnect();
  try {
    const data = await client.callTool("hwc_sign", accountName ? { accountName } : {});
    printDebug(data);
    printRaw(data);
    if (data?.success) {
      log("🎉", `签到成功! ${data.data.message || ""}`);
      if (data.data.points != null) log("💰", `获得积分: ${data.data.points}`);
      if (data.data.continuousDays != null) log("📅", `连续签到: ${data.data.continuousDays} 天`);
    } else {
      log("❌", `签到失败: ${data?.error || "未知错误"}`);
      if (data?.error_code) log("🏷️", `错误码: ${data.error_code}`);
      if (data?.error?.includes("accountName") || data?.error?.includes("account_name")) {
        log("💡", "请设置账号名: hwc-grow set-account 你的华为云账号名");
      }
      process.exitCode = 1;
    }
  } finally { cleanup(bridge); }
}

async function cmdStatus() {
  log("🔍", "查询签到状态...");
  const { bridge, client } = await startBridgeAndConnect();
  try {
    const data = await client.callTool("hwc_get_sign_status");
    printDebug(data);
    printRaw(data);
    if (data?.success) {
      const { signed, points, continuousDays, lastSignTime, signCount } = data.data;
      log("📊", `签到状态: ${signed ? "今日已签到 ✓" : "今日未签到 ✗"}`);
      if (points != null) log("💰", `每次积分: ${points}`);
      if (continuousDays != null) log("📅", `连续签到: ${continuousDays} 天`);
      if (signCount != null) log("📈", `累计签到: ${signCount} 次`);
      if (lastSignTime) log("🕐", `上次签到: ${lastSignTime}`);
    } else {
      log("❌", `查询失败: ${data?.error || "未知错误"}`);
      process.exitCode = 1;
    }
  } finally { cleanup(bridge); }
}

async function cmdPoints() {
  log("💰", "查询积分...");
  const { bridge, client } = await startBridgeAndConnect();
  try {
    const data = await client.callTool("hwc_get_points");
    printDebug(data);
    printRaw(data);
    if (data?.success) {
      log("✅", `当前积分: ${data.data.points}`);
      if (data.data.totalEarned != null) log("📈", `累计获得: ${data.data.totalEarned}  累计消耗: ${data.data.totalUsed}`);
    } else {
      log("❌", `查询失败: ${data?.error || "未知错误"}`);
      process.exitCode = 1;
    }
  } finally { cleanup(bridge); }
}

async function cmdTasks() {
  const status = getArg("status") || "all";
  log("📋", `查询任务列表 (status=${status})...`);
  const { bridge, client } = await startBridgeAndConnect();
  try {
    const data = await client.callTool("hwc_get_tasks", { status });
    printDebug(data);
    if (data?.success) {
      log("✅", `任务总数: ${data.data.total}`);
      for (const task of data.data.tasks) {
        const id = task.task_id || task.taskId || "?";
        const title = task.title || "未知";
        const pts = task.points || "?";
        console.log(`   ${id}: ${title} (+${pts})`);
      }
    } else {
      log("❌", `查询失败: ${data?.error || "未知错误"}`);
      process.exitCode = 1;
    }
  } finally { cleanup(bridge); }
}

async function cmdSetAccount() {
  const name = args[1];
  if (!name) {
    log("❌", "请提供账号名: hwc-grow set-account 你的华为云账号名");
    process.exit(1);
  }
  log("💾", `设置账号名: ${name}`);
  const { bridge, client } = await startBridgeAndConnect();
  try {
    const data = await client.callTool("hwc_sign", { accountName: name });
    if (data?.error?.includes("account")) {
      log("💡", "账号名已通过 Bridge 传递给扩展，扩展会存入 chrome.storage");
    }
    log("✅", `账号名已设置: ${name}`);
    log("💡", "后续签到无需再传 --account，会自动读取");
  } finally { cleanup(bridge); }
}

async function cmdAgent() {
  const accountName = getArg("account");
  log("🚀", "启动完整自动签到流程");

  const { bridge, client } = await startBridgeAndConnect();
  try {
    log("🔍", "查询签到状态...");
    const statusData = await client.callTool("hwc_get_sign_status");
    printDebug(statusData);

    if (!statusData?.success) {
      log("❌", `查询签到状态失败: ${statusData?.error || "未知错误"}`);
      process.exitCode = 1;
      return;
    }

    const { signed, points, continuousDays, lastSignTime } = statusData.data;
    log("📊", `签到状态: ${signed ? "今日已签到 ✓" : "今日未签到 ✗"}`);
    if (points != null) log("💰", `每次积分: ${points}`);
    if (continuousDays != null) log("📅", `连续签到: ${continuousDays} 天`);
    if (lastSignTime) log("🕐", `上次签到: ${lastSignTime}`);

    if (signed) {
      log("✅", "今日已签到，无需重复操作");
    } else {
      log("✍️", "执行签到...");
      const signData = await client.callTool("hwc_sign", accountName ? { accountName } : {});
      printDebug(signData);
      printRaw(signData);

      if (!signData?.success) {
        log("❌", `签到失败: ${signData?.error || "未知错误"}`);
        if (signData?.error_code) log("🏷️", `错误码: ${signData.error_code}`);
        if (signData?.error?.includes("account")) {
          log("💡", "请设置账号名: hwc-grow set-account 你的华为云账号名");
        }
        process.exitCode = 1;
        return;
      }

      log("🎉", `签到成功! ${signData.data.message || ""}`);
      if (signData.data.points != null) log("💰", `获得积分: ${signData.data.points}`);
      if (signData.data.continuousDays != null) log("📅", `连续签到: ${signData.data.continuousDays} 天`);
    }

    log("💰", "查询最新积分...");
    const pointsData = await client.callTool("hwc_get_points");
    printDebug(pointsData);
    if (pointsData?.success) log("✅", `当前积分: ${pointsData.data.points}`);

    log("📋", "查询待完成任务...");
    const tasksData = await client.callTool("hwc_get_tasks", { status: "pending" });
    if (tasksData?.success && tasksData.data.tasks?.length > 0) {
      log("📝", `待完成任务 (${tasksData.data.total}):`);
      for (const task of tasksData.data.tasks) {
        console.log(`   • ${task.title || task.task_id || "未知"} (+${task.points || "?"})`);
      }
    } else if (tasksData?.success) {
      log("✅", "无待完成任务");
    }

    log("✅", "流程完成");
  } finally { cleanup(bridge); }
}

function cmdServe() {
  if (!process.env.MCP_BRIDGE_TOKEN || process.env.MCP_BRIDGE_TOKEN.length < 32) {
    log("❌", "请先设置至少 32 字符的 MCP_BRIDGE_TOKEN，并在扩展设置页保存相同令牌");
    process.exitCode = 1;
    return;
  }
  log("🔧", "启动 MCP Server (stdio 模式)...");
  const bridge = spawn(process.execPath, [bridgeScript], {
    stdio: "inherit",
    env: { ...process.env },
  });
  bridge.on("exit", (code) => process.exit(code ?? 0));
}

async function main() {
  switch (subcommand) {
    case "sign":        await cmdSign(); break;
    case "status":      await cmdStatus(); break;
    case "points":      await cmdPoints(); break;
    case "tasks":       await cmdTasks(); break;
    case "set-account": await cmdSetAccount(); break;
    case "agent":       await cmdAgent(); break;
    case "serve":       cmdServe(); break;
    case "help":
    case "--help":
    case "-h":
    default:            printHelp(); break;
  }
}

main().catch((err) => {
  log("❌", `Fatal: ${err.message || JSON.stringify(err)}`);
  process.exit(1);
});
