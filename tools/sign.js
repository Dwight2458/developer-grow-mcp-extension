import { apiClient } from '../lib/api-client.js';

export const signTool = {
  name: 'hwc_sign',
  description: '华为云开发者成长中心签到。accountName 可选，首次传入后自动记忆。',
  inputSchema: {
    type: 'object',
    properties: {
      accountName: {
        type: 'string',
        description: '华为云账号名（如 example-account）。不填则自动读取已存储的账号名。'
      }
    },
    required: []
  },

  async execute(args) {
    try {
      let accountName = args.accountName || await apiClient.getAccountName();

      if (!accountName) {
        return {
          success: false,
          error: '无法获取 account_name。请传入 accountName 参数，或先调用一次带 accountName 的签到。'
        };
      }

      if (args.accountName) {
        try { await chrome.storage.local.set({ accountName: args.accountName }); } catch {}
        apiClient.accountName = args.accountName;
        console.debug('[hwc_sign] accountName 已持久化到扩展存储');
      }

      const result = await apiClient.post('/rest/developer/user/hdcommunitysoservice/v1/growth/sign', {
        account_name: accountName
      });

      if (result.error_code && result.error_code !== 'HD.00000000') {
        return {
          success: false,
          error: result.error_msg || result.error_message || '签到失败',
          error_code: result.error_code
        };
      }

      return {
        success: true,
        data: {
          points: result.bonus || result.points,
          continuousDays: result.sign_continuity_count || result.continuousDays,
          message: '签到成功'
        }
      };
    } catch (error) {
      if (error.message === 'SESSION_EXPIRED') {
        return { success: false, error: '会话已过期，请重新登录' };
      }
      return { success: false, error: error.message };
    }
  }
};
