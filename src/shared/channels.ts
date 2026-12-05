export const CHANNELS = {
  app: {
    info: 'app:info',
    backupNow: 'app:backupNow',
    backupList: 'app:backupList',
    openPath: 'app:openPath'
  },
  project: {
    list: 'project:list',
    create: 'project:create',
    update: 'project:update',
    remove: 'project:remove'
  },
  settings: {
    get: 'settings:get',
    set: 'settings:set',
    pickRootDir: 'settings:pickRootDir'
  }
} as const

export type AppChannel = (typeof CHANNELS.app)[keyof typeof CHANNELS.app]
export type ProjectChannel = (typeof CHANNELS.project)[keyof typeof CHANNELS.project]
export type SettingsChannel = (typeof CHANNELS.settings)[keyof typeof CHANNELS.settings]
