# 华为云开发者成长中心 - MCP方案设计

## 目标

将华为云开发者成长中心的各个积分任务封装为**Agent可直接调用的MCP工具**，使Agent能够自主完成签到、任务查询、积分兑换等操作。

## 架构概览

```
┌─────────────────────────────────────────────────────────────────┐
│                        Agent (外部LLM)                          │
│                    MCP Client (标准MCP协议)                      │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ MCP (JSON-RPC 2.0 over WebSocket)
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                   MCP Server (Chrome扩展)                        │
│                                                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                    工具注册表 (Tool Registry)             │  │
│  │  - hwc_sign: 签到                                         │  │
│  │  - hwc_get_tasks: 获取任务列表                            │  │
│  │  - hwc_get_points: 查询积分                               │  │
│  │  - hwc_exchange: 积分兑换                                 │  │
│  │  - hwc_get_sign_status: 获取签到状态                      │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │              浏览器上下文管理器 (Browser Context)          │  │
│  │  - 自动携带Cookie (withCredentials)                       │  │
│  │  - 自动管理CSRF Token (15分钟有效期，自动刷新)            │  │
│  │  - 会话过期检测与处理                                      │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                    HTTP客户端 (Axios)                     │  │
│  │  - 封装签到、任务、积分等API调用                          │  │
│  │  - 统一错误处理                                           │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ 实际HTTP请求 (浏览器上下文)
                              ▼
                    https://devdata.huaweicloud.com/...
```

## 核心组件设计

### 1. Chrome扩展结构

```
hwc-mcp-extension/
├── manifest.json           # 扩展配置
├── background.js           # Service Worker (MCP Server宿主)
├── content.js              # Content Script (操作页面DOM)
├── tools/
│   ├── index.js            # 工具注册表
│   ├── sign.js             # 签到工具
│   ├── tasks.js            # 任务工具
│   └── points.js           # 积分工具
├── lib/
│   ├── api-client.js       # API调用封装
│   ├── csrf-manager.js     # CSRF Token管理
│   └── mcp-protocol.js     # MCP协议实现
└── icons/
    └── icon.png
```

### 2. manifest.json 配置

```json
{
  "manifest_version": 3,
  "name": "HWC Growth Center MCP Server",
  "version": "1.0.0",
  "description": "华为云开发者成长中心MCP工具集",
  "permissions": [
    "activeTab",
    "storage",
    "alarms",
    "nativeMessaging"
  ],
  "host_permissions": [
    "https://developer.huaweicloud.com/*",
    "https://devdata.huaweicloud.com/*"
  ],
  "background": {
    "service_worker": "background.js"
  }
}
```

### 3. MCP协议实现

使用JSON-RPC 2.0 over WebSocket：

```javascript
// 工具调用请求
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "hwc_sign",
    "arguments": {}
  }
}

// 响应
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "success": true,
    "data": {
      "points": 495,
      "continuousDays": 3,
      "message": "签到成功"
    }
  }
}
```

## 工具定义

### 1. hwc_sign (签到)

```json
{
  "name": "hwc_sign",
  "description": "华为云开发者成长中心签到",
  "inputSchema": {
    "type": "object",
    "properties": {},
    "required": []
  }
}
```

**返回值**
```json
{
  "success": true,
  "data": {
    "points": 495,
    "continuousDays": 3,
    "message": "签到成功"
  }
}
```

### 2. hwc_get_sign_status (获取签到状态)

```json
{
  "name": "hwc_get_sign_status",
  "description": "获取当前签到状态",
  "inputSchema": {
    "type": "object",
    "properties": {},
    "required": []
  }
}
```

### 3. hwc_get_tasks (获取任务列表)

```json
{
  "name": "hwc_get_tasks",
  "description": "获取成长中心任务列表",
  "inputSchema": {
    "type": "object",
    "properties": {
      "status": {
        "type": "string",
        "enum": ["all", "completed", "pending"],
        "default": "all"
      }
    },
    "required": []
  }
}
```

### 4. hwc_get_points (查询积分)

```json
{
  "name": "hwc_get_points",
  "description": "查询当前积分",
  "inputSchema": {
    "type": "object",
    "properties": {},
    "required": []
  }
}
```

### 5. hwc_exchange (积分兑换)

```json
{
  "name": "hwc_exchange",
  "description": "积分兑换代金券",
  "inputSchema": {
    "type": "object",
    "properties": {
      "couponType": {
        "type": "string",
        "enum": ["5", "10", "20", "50", "100", "200"],
        "description": "代金券面额(元)"
      }
    },
    "required": ["couponType"]
  }
}
```

## CSRF Token管理

```javascript
class CsrfManager {
  private token: string | null = null;
  private expiresAt: number = 0;

  async getToken(): Promise<string> {
    // 检查是否过期（提前5分钟刷新）
    if (this.token && Date.now() < this.expiresAt - 5 * 60 * 1000) {
      return this.token;
    }

    // 重新获取
    const response = await fetch('https://devdata.huaweicloud.com/api/get-ainfo', {
      credentials: 'include'
    });

    this.token = response.headers.get('csrf');
    this.expiresAt = Date.now() + 15 * 60 * 1000; // 15分钟

    return this.token;
  }
}
```

## 会话过期处理

当API返回特定错误码时，触发重新登录：

```javascript
// axios响应拦截器
if (errorCode === 'HD.35020021' || response?.status === 401) {
  // 通知Agent会话已过期，需要用户重新登录
  throw new Error('SESSION_EXPIRED: Please re-login in browser');
}
```

## Agent集成指引

### MCP Server启动流程

1. 用户在Chrome浏览器中安装扩展
2. 用户登录 developer.huaweicloud.com
3. 扩展自动连接到Agent（通过WebSocket或stdio）
4. Agent发现可用工具，开始任务执行

### Agent调用示例

```
Agent: "帮我签到并查询当前积分"
  │
  ├─► MCP: tools/call "hwc_sign"
  │     │
  │     └─► Chrome扩展执行签到
  │         │
  │         └─► 返回: {"success": true, "points": 495}
  │
  ├─► MCP: tools/call "hwc_get_points"
  │     │
  │     └─► Chrome扩展查询积分
  │         │
  │         └─► 返回: {"success": true, "points": 495, "continuousDays": 3}
  │
  └─► "签到成功，当前积分495，连续签到3天"
```

## 已知限制与解决方案

| 限制 | 影响 | 解决方案 |
|------|------|----------|
| 需要浏览器已登录 | Agent无法自动登录 | 提示用户手动登录，或提供登录引导 |
| CSRF Token15分钟过期 | 长时间任务可能失败 | 自动刷新机制，提前5分钟刷新 |
| 浏览器扩展需安装 | 部署成本 | 提供安装包或企业部署方案 |
| 某些任务需要页面交互 | 无法完全自动化 | 拆分为"可自动"和"需人工"两类 |

## 实施计划

### Phase 1: 核心框架 (1-2周)
- [ ] Chrome扩展项目搭建
- [ ] MCP协议实现
- [ ] 基础工具注册与路由

### Phase 2: 工具开发 (2-3周)
- [ ] 签到工具 (hwc_sign)
- [ ] 签到状态查询 (hwc_get_sign_status)
- [ ] 任务列表查询 (hwc_get_tasks)
- [ ] 积分查询 (hwc_get_points)
- [ ] 积分兑换 (hwc_exchange)

### Phase 3: 完善与优化 (1周)
- [ ] CSRF自动刷新
- [ ] 会话过期处理
- [ ] 错误处理与重试
- [ ] 日志与监控

### Phase 4: 测试与文档 (1周)
- [ ] 单元测试
- [ ] 集成测试
- [ ] Agent集成文档
- [ ] 用户使用指南

## 相关文件

- 上下文总结: `HWC_Grow_Center_Agent_Summary.md`
- API分析: `D:\Download\hdcommunitysoservice-sign-api-analysis.md`
- 前端代码: `D:\Project\frontend\HDGrowthPortal`
