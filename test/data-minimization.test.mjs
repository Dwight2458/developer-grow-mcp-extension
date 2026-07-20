import assert from 'node:assert/strict';
import test from 'node:test';

import { apiClient } from '../lib/api-client.js';
import { apiLog, clearApiLogs, getApiLogs } from '../lib/debug-log.js';
import { exchangeTool } from '../tools/exchange.js';
import { pointsDetailTool } from '../tools/points-detail.js';
import { pointsTool } from '../tools/points.js';
import { signStatusTool } from '../tools/sign-status.js';
import { tasksTool } from '../tools/tasks.js';

const originalGet = apiClient.get.bind(apiClient);
const originalPost = apiClient.post.bind(apiClient);

test.afterEach(() => {
  apiClient.get = originalGet;
  apiClient.post = originalPost;
  clearApiLogs();
});

function assertMinimized(result) {
  assert.equal(result.success, true);
  assert.equal('raw' in result, false);
  assert.equal('_debug' in result, false);
  assert.doesNotMatch(JSON.stringify(result), /private-backend-field|secret-account/);
}

test('read tools return only their normalized schemas', async () => {
  apiClient.get = async (requestPath) => requestPath.endsWith('bonus-beans')
    ? { beans: 10, total_earned: 20, total_used: 10, private: 'private-backend-field' }
    : { sign_flag: 1, bonus: 5, sign_count: 2, private: 'private-backend-field' };
  apiClient.post = async (requestPath) => requestPath.includes('bonus-flow')
    ? { records: [], total: 0, page_no: 1, page_size: 20, private: 'private-backend-field' }
    : { QueryMissionDtoList: [], total: 0, private: 'private-backend-field' };

  assertMinimized(await pointsTool.execute({}));
  assertMinimized(await pointsDetailTool.execute({}));
  assertMinimized(await signStatusTool.execute({}));
  assertMinimized(await tasksTool.execute({}));
});

test('exchange results exclude backend-only fields and diagnostics', async () => {
  apiClient.post = async () => ({
    error_code: 'HD.00000000',
    id: 'order-1',
    code: 'accepted',
    account_name: 'secret-account',
    private: 'private-backend-field'
  });
  assertMinimized(await exchangeTool.execute({ prizeId: 'prize-1', count: 1 }));
});

test('debug log redacts sensitive keys and bounds raw strings', () => {
  apiLog('POST', 'https://example.invalid', {
    requestBody: { account_name: 'secret-account', harmless: 'ok' },
    responseHeaders: { csrf: 'live-token', server: 'example' },
    responseRaw: 'x'.repeat(500)
  });
  const serialized = JSON.stringify(getApiLogs());
  assert.doesNotMatch(serialized, /secret-account|live-token/);
  assert.match(serialized, /\[REDACTED\]/);
  assert.ok(getApiLogs()[0].responseRaw.length <= 201);
});
