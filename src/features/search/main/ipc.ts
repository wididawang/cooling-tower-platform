import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import { searchGlobal } from '@features/search/main/searchService'
import type { GlobalSearchResult } from '@features/search/types'

/** 顶栏全局搜索：只检索工程资料库与客户订单 */
export function registerSearchIpc(): void {
  handle(
    CHANNELS.search.global,
    z.string().max(120),
    (keyword): GlobalSearchResult => searchGlobal(keyword)
  )
}