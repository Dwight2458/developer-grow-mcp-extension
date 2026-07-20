console.debug('[HWC Growth MCP] Content script loaded');

function extractAccountName() {
  const selectors = [
    '.user-name', '.username', '.account-name',
    '[class*="user-name"]', '[class*="accountName"]',
    '[class*="user-info"] .name', '.header-user .name'
  ];
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    const value = element?.textContent?.trim();
    if (value && value.length <= 128) return value;
  }
  return null;
}

async function storeAccountName() {
  const accountName = extractAccountName();
  if (!accountName) return;
  await chrome.runtime.sendMessage({ type: 'store_account_name', accountName }).catch(() => {});
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  setTimeout(storeAccountName, 2000);
} else {
  document.addEventListener('DOMContentLoaded', () => setTimeout(storeAccountName, 2000), { once: true });
}
