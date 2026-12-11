// The preload bridge contract the renderer sees (P0-Q2). Shared by the launch smoke against the
// built main process and the installed-app smoke (P0-Q4), so both hold the shipped app to one list.

export const APP_TITLE = 'مجرة';

/** Own keys of window.majarra, sorted. */
export const EXPECTED_BRIDGE_KEYS: readonly string[] = [
  'channels',
  'copyText',
  'invoke',
  'onRoutineFired',
  'onRunEvent',
  'onThreadUpdated',
  'onUsageUpdated',
];

/** window.majarra.channels, in order. */
export const EXPECTED_CHANNELS: readonly string[] = [
  'app.ping',
  'engine.detect',
  'thread.list',
  'thread.create',
  'thread.get',
  'thread.send',
  'approval.decide',
  'settings.getLocale',
  'settings.setLocale',
  'run.reportPaint',
  'engine.prewarm',
  'approval.listPending',
  'run.stopAll',
  'run.cancel',
  'tool.get',
  'secret.put',
  'secret.delete',
  'secret.list',
  'secret.has',
  'usage.today',
  'usage.runs',
  'usage.daily',
  'memory.list',
  'memory.add',
  'memory.update',
  'memory.forget',
  'bot.list',
  'bot.get',
  'bot.create',
  'bot.update',
  'bot.delete',
  'room.list',
  'room.get',
  'room.create',
  'room.update',
  'room.delete',
  'audit.list',
  'routine.list',
  'routine.get',
  'routine.create',
  'routine.update',
  'routine.delete',
  'routine.runNow',
  'routine.parseSchedule',
];
