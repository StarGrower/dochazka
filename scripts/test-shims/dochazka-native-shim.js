// Náhrada nativního modulu pro testy datové vrstvy - chová se jako bez sítě.
// Upozornění si pamatuje v `notifications` (id -> { title, body, fireAtMs, data }).
const notifications = new Map();
exports.notifications = notifications;
exports.default = {
  roadDistance: () => Promise.reject(new Error('offline (test)')),
  scheduleNotification: (id, title, body, fireAtMs, actions, data) => notifications.set(id, { title, body, fireAtMs, data }),
  cancelNotification: (id) => notifications.delete(id),
  pendingNotificationIds: () => Promise.resolve([...notifications.keys()]),
  getBackupFolder: () => ({ configured: false, accessible: false, name: '', error: '' }),
  getKeyStatus: () => ({ exists: false, synchronizable: false }),
};
exports.__esModule = true;
