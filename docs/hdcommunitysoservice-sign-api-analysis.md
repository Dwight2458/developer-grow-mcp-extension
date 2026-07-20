# hdcommunitysoservice/v1/growth/sign 接口调用分析

## 1. 接口调用位置

**文件：`src/api/bonus-user.ts`**

提供两个函数调用该接口：

```typescript
// 获取签到信息（登录用户）
export function signMessage() {
  return createHdcRequest<ApiResponse<any>>('/rest/developer/user/hdcommunitysoservice/v1/growth/sign', 'get', {}, { messageErrorPrompt: true });
}

// 执行签到动作（登录用户）
export function signActive(data: any) {
  return createHdcRequest<ApiResponse<any>>('/rest/developer/user/hdcommunitysoservice/v1/growth/sign', 'post', data);
}
```

## 2. 完整 URL 拼接

**文件：`src/api/axios.ts`**

`createHdcRequest` 函数将 `HDC_PREFIX = '/rest/developer/fwdu'` 与 url 拼接：

```typescript
export async function createHdcRequest<R, D = any>(
  url: string,
  method: string,
  data?: D,
  config?: ApiConfig<D>
): Promise<AxiosResponse<R>> {
  return service(HDC_PREFIX + url, {
    method,
    responseType: 'json',
    ...config,
    data,
  } as AxiosRequestConfig);
}
```

**实际请求 URL：**
```
https://devdata.huaweicloud.com/rest/developer/fwdu/rest/developer/user/hdcommunitysoservice/v1/growth/sign
```

## 3. 用户登录状态认证机制

**文件：`src/api/axios.ts`**

| 机制 | 配置位置 | 说明 |
|------|----------|------|
| **Cookie 自动携带** | 第18行 `withCredentials: true` | 浏览器自动携带 `domain=.huaweicloud.com` 的 Cookie（包括 `hw_todaytime`, `hw_todaytime_ios` 等） |
| **CSRF Token** | 第30-36行 `requestWithCsrf` | 当URL含 `/fwdu/rest/developer` 时，从 `VITE_APP_CSRF_URL_M2` 获取 CSRF token，添加到请求头 |
| **登录态检查** | `src/main.ts:26-27` | 应用启动时调用 `isLogin()` 检查登录状态，结果存入 `store.state.app.isLogin` |
| **会话过期处理** | 第35行 `onSessionExpired: login` | CSRF 或请求返回过期时，触发重新登录流程 |

**`@cloud/eco-devkit` 库的 `defineLogin` 配置** (`src/service/login.service.ts:5-9`)：

```typescript
const { checkLogin, logout, isLogin, login } = defineLogin({
  authDomain: VUE_APP_AUTH_DOMAIN,
  checkLoginUrl: VUE_APP_ISLOGIN_URL,
  minInterval: 5 * 1000,
});
```

## 4. 总结

**后端通过以下字段识别登录状态：**

1. **Cookie** - 浏览器自动携带的 `hw_todaytime` 等认证 Cookie
2. **CSRF Token** - 通过 `requestWithCsrf` 插件从后端获取并添加到请求头
3. **应用层的 `isLogin` 状态** - 存储在 Vuex store 中
