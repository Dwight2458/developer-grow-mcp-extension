import { apiClient } from '../lib/api-client.js';

export const pointsDetailTool = {
  name: 'hwc_get_points_detail',
  description: '获取积分明细列表',
  inputSchema: {
    type: 'object',
    properties: {
      pageNo: { type: 'number', default: 1, description: '页码' },
      pageSize: { type: 'number', default: 20, description: '每页数量' }
    },
    required: []
  },

  async execute(args) {
    try {
      const pageNo = args.pageNo || 1;
      const pageSize = args.pageSize || 20;
      const result = await apiClient.post(
        '/rest/developer/user/hdcommunitysoservice/v1/growth/bonus-flow',
        { page_no: pageNo, page_size: pageSize }
      );

      if (result.error_code && result.error_code !== 'HD.00000000') {
        return {
          success: false,
          error: result.error_message || '获取积分明细失败',
          error_code: result.error_code
        };
      }

      return {
        success: true,
        data: {
          records: result.records || [],
          total: result.total || 0,
          pageNo: result.page_no,
          pageSize: result.page_size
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
