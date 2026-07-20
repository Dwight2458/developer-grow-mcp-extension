const tokenInput = document.querySelector('#bridgeToken');
const status = document.querySelector('#status');

chrome.storage.local.get('bridgeToken').then(({ bridgeToken }) => {
  tokenInput.value = bridgeToken || '';
});

document.querySelector('#generate').addEventListener('click', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  tokenInput.value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  status.textContent = '已生成，请保存并复制到 MCP_BRIDGE_TOKEN。';
});

document.querySelector('#save').addEventListener('click', async () => {
  const bridgeToken = tokenInput.value.trim();
  if (bridgeToken.length < 32) {
    status.textContent = '令牌至少需要 32 个字符。';
    return;
  }
  await chrome.storage.local.set({ bridgeToken });
  await chrome.runtime.sendMessage({ type: 'bridge_token_updated' }).catch(() => {});
  status.textContent = '已保存。请使用相同令牌启动 Bridge。';
});
