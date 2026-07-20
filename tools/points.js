import { apiClient } from '../lib/api-client.js';

export const pointsTool = {
  name: 'hwc_get_points',
  description: '查询当前积分',
  inputSchema: {
    type: 'object',
    properties: {},
    required: []
  },

  async execute(args) {
    try {
      const result = await apiClient.get('/rest/developer/user/hdcommunitysoservice/v1/growth/bonus-beans');

      if (result.error_code && result.error_code !== 'HD.00000000') {
        return {
          success: false,
          error: result.error_msg || result.error_message || '获取积分失败',
          error_code: result.error_code
        };
      }

      return {
        success: true,
        data: {
          points: result.beans ?? result.points,
          totalEarned: result.total_earned ?? result.totalEarned,
          totalUsed: result.total_used ?? result.totalUsed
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
