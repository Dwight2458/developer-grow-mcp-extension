import { apiClient } from '../lib/api-client.js';

export const exchangeTool = {
  name: 'hwc_exchange',
  description: '积分兑换代金券',
  inputSchema: {
    type: 'object',
    properties: {
      prizeId: { type: 'string', description: '奖品ID' },
      count: { type: 'number', default: 1, description: '兑换数量' }
    },
    required: ['prizeId']
  },

  async execute(args) {
    try {
      const result = await apiClient.post('/rest/developer/user/hdcommunitysoservice/v1/growth/prize-exchange', {
        id: args.prizeId,
        prize_count: args.count || 1
      });

      if (result.error_code && result.error_code !== 'HD.00000000') {
        return {
          success: false,
          error: result.error_message || '兑换失败',
          error_code: result.error_code
        };
      }

      return {
        success: true,
        data: {
          orderId: result.id,
          orderCode: result.code,
          message: '兑换成功'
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
