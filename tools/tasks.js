import { apiClient } from '../lib/api-client.js';

export const tasksTool = {
  name: 'hwc_get_tasks',
  description: '获取成长中心任务列表',
  inputSchema: {
    type: 'object',
    properties: {
      status: {
        type: 'string',
        enum: ['all', 'completed', 'pending'],
        default: 'all',
        description: '任务状态筛选'
      },
      pageNo: {
        type: 'number',
        default: 1,
        description: '页码'
      },
      pageSize: {
        type: 'number',
        default: 20,
        description: '每页数量'
      }
    },
    required: []
  },

  async execute(args) {
    try {
      const status = args.status || 'all';
      const pageNo = args.pageNo || 1;
      const pageSize = args.pageSize || 20;
      const query = `?status=${encodeURIComponent(status)}&page_no=${pageNo}&page_size=${pageSize}`;
      const result = await apiClient.post(
        '/rest/developer/user/hdcommunitysoservice/v1/growth/mission/query-mission-list-by-condition' + query,
        { status, page_no: pageNo, page_size: pageSize }
      );

      if (result.error_code && result.error_code !== 'HD.00000000') {
        return {
          success: false,
          error: result.error_msg || result.error_message || '获取任务列表失败',
          error_code: result.error_code
        };
      }

      return {
        success: true,
        data: {
          tasks: result.QueryMissionDtoList || result.missions || result.records || result.list || [],
          total: result.total || 0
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
