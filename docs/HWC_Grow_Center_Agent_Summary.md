# 华为云开发者成长中心Agent化改造 - 上下文总结

## 背景

用户接到了一个任务：**重构华为云开发者成长中心，使其对Agent友好**。核心目标是将各个积分任务做成Agent可以直接执行的操作（提供API、CLI、MCP等方式）。

## 挑战

1. **业务服务部署在内网**，只通过页面调用接口访问（需要IAM认证）
2. **没有开放公共API**
3. **直接让Agent操作浏览器失败率高**，且背离Agent友好的初衷

## 探索过程

### 1. 尝试直接API调用

**获取IAM Token**
- 华为云IAM认证端点：`https://iam.myhuaweicloud.com/v3/auth/tokens`
- 返回201成功，获取到`X-Subject-Token`

**签到接口分析**
- URL: `https://devdata.huaweicloud.com/rest/developer/fwdu/rest/developer/user/hdcommunitysoservice/v1/growth/sign`
- 方法: POST
- 认证依赖：
  - Cookie（`cbc-sid`, `csrf-eco`, `hd-csrf`等）
  - CSRF Token（从`https://devdata.huaweicloud.com/api/get-ainfo`获取，有效期15分钟）
  - `X-Auth-Token`请求头

**问题**
- IAM Token获取成功，但调用签到接口返回403 "not login"
- 原因：内部服务依赖`developer.huaweicloud.com`域的浏览器会话Cookie，这些Cookie有httponly/IP绑定等安全策略，无法通过requests直接复制使用

### 2. 前端代码分析

**关键文件**
- `src/api/bonus-user.ts` - 签到API定义
- `src/api/axios.ts` - axios封装，CSRF处理逻辑
- `.env.production` - 生产环境配置

**CSRF获取机制**
- URL: `https://devdata.huaweicloud.com/api/get-ainfo`
- 从响应头`csrf`字段获取token
- 注意：需要在已登录的浏览器上下文中调用

**认证机制**
- `withCredentials: true` - 自动携带Cookie
- `requestWithCsrf`插件 - 对`/fwdu/rest/developer`路径自动添加CSRF token
- 会话过期时触发重新登录

### 3. 登录流程分析（从Console日志）

```
1. 用户在登录页输入账号密码，点击登录
2. 跳转至 oauth-login1.cloud.huawei.com 进行OAuth认证
3. 重定向至 CAS (Central Authentication Service)
4. 成功后返回 ticket，携带ticket回调至 developer.huaweicloud.com
5. 完成登录，种植会话Cookie
```

### 4. 示例账号信息（非真实数据）

```
用户名: example-account
昵称: Example User
账号ID: example-account-id
```

## 结论

**直接API调用的路走不通**，因为：
1. 内部服务依赖浏览器会话Cookie
2. Cookie有安全策略，无法跨环境使用
3. 登录流程复杂，涉及OAuth + CAS多重跳转

## 确定的技术方向

**基于浏览器扩展的MCP Server**

核心思路：
- 开发一个浏览器扩展，作为MCP Server运行
- Agent通过MCP协议调用扩展提供的工具
- 扩展在浏览器上下文中执行API调用（天然继承Cookie、CSRF）
- 扩展将结果返回给Agent

## 踩坑记录

1. ❌ 以为IAM Token可以直接用于内部服务 - **错误**，内部服务用的是开发者门户会话而非IAM Token
2. ❌ 直接复制浏览器Cookie到requests - **失败**，Cookie有安全策略
3. ❌ 猜测login接口URL - **错误**，需要从浏览器Network实际捕获
4. ✅ CSRF token确实从`/api/get-ainfo`响应头获取
5. ✅ 在已登录的浏览器中调用签到接口是可行的

## 相关文件

- 前端代码: `D:\Project\frontend\HDGrowthPortal`
- 接口分析: `D:\Download\hdcommunitysoservice-sign-api-analysis.md`
- Demo脚本: `D:\Download\hwc_sign_demo.py`
