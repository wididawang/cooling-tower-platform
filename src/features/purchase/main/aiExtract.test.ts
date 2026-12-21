import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseJsonObject } from '@features/settings/main/aiClient'
import { extractDocumentWithAi } from '@features/purchase/main/aiExtract'

let receivedAuth = ''
let receivedModel = ''
let receivedBody = ''

const server = createServer((request, response) => {
  receivedAuth = String(request.headers.authorization ?? '')
  let body = ''
  request.on('data', (chunk) => {
    body += String(chunk)
  })
  request.on('end', () => {
    receivedBody = body
    try {
      receivedModel = (JSON.parse(body) as { model?: string }).model ?? ''
    } catch {
      receivedModel = ''
    }
    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                '```json\n{"docType":"合同","projectName":"无锡某项目","customer":"某某公司","contractNo":"HT-2026-01","towers":[{"model":"kbl-400t","qty":"2"}],"towerModel":"kbl-400t","modelOptions":["KBL-500T"],"towerQty":"2","circulation":"500 m3/h","summary":"采购两台冷却塔","keyTerms":["付款 3-6-1"],"risks":["交期未写"],"confidence":0.9}\n```'
            }
          }
        ]
      })
    )
  })
})

let baseUrl = ''

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  baseUrl = `http://127.0.0.1:${port}/v1`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('extractDocumentWithAi', () => {
  it('把在线 JSON 转成采购可用的结构化结果', async () => {
    const result = await extractDocumentWithAi(
      { baseUrl, apiKey: 'test-key', model: 'test-model', timeoutSec: 20 },
      { name: '合同.pdf', text: '冷却塔 KBL-400T 2 台，客户某某公司', knownModels: ['KBL-400T'] }
    )
    expect(receivedAuth).toBe('Bearer test-key')
    expect(receivedModel).toBe('test-model')
    expect(receivedBody).toContain('合同.pdf')
    expect(result.towerModel).toBe('KBL-400T')
    expect(result.towerQty).toBe(2)
    expect(result.towers).toEqual([{ model: 'KBL-400T', qty: 2 }])
    expect(result.circulation).toBe('500 m3/h')
    expect(result.modelOptions).toEqual(['KBL-500T'])
    expect(result.insight.customer).toBe('某某公司')
    expect(result.insight.contractNo).toBe('HT-2026-01')
    expect(result.insight.risks).toEqual(['交期未写'])
  })

  it('模型前后带解释文字也能取出 JSON', () => {
    expect(parseJsonObject('结果如下：{"a":1} 以上')).toEqual({ a: 1 })
    expect(() => parseJsonObject('没有 JSON')).toThrow()
  })
})
