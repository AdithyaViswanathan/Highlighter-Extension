const MENU_ID = "smart-highlighter-highlight-selection";

function registerMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Highlight selection",
      contexts: ["selection"]
    });
  });
}

chrome.runtime.onInstalled.addListener(registerMenu);
chrome.runtime.onStartup.addListener(registerMenu);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  chrome.tabs.sendMessage(tab.id, {
    type: "HIGHLIGHT_SELECTION",
    selectionText: info.selectionText || ""
  }).catch(() => {
    // Content script not present on this page (chrome://, web store, etc.)
  });
});
