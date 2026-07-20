import { apiClient } from '../lib/api-client.js';

export const signStatusTool = {
  name: 'hwc_get_sign_status',
  description: '获取当前签到状态',
  inputSchema: {
    type: 'object',
    properties: {},
    required: []
  },

  async execute(args) {
    try {
      const result = await apiClient.get('/rest/developer/user/hdcommunitysoservice/v1/growth/sign');

      if (result.error_code && result.error_code !== 'HD.00000000') {
        return {
          success: false,
          error: result.error_msg || result.error_message || '获取签到状态失败',
          error_code: result.error_code
        };
      }

      return {
        success: true,
        data: {
          signed: result.sign_flag === 1 || result.sign_mission_status === true,
          points: result.bonus,
          continuousDays: result.sign_continuity_count,
          lastSignTime: result.last_sign_time,
          signCount: result.sign_count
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
