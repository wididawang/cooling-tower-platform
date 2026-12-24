/** 解析任务与事件类型占位，避免 libraryParser 与 libraryRepo 互相导入类型形成循环依赖问题 */
export interface LibraryParseJob {
  fileId: string
  fileVersionId: string | null
  versionNumber: number
  checksum: string
  storageKey: string
  fileSize: number
  name: string
  extension: string | null
  attemptCount: number
}