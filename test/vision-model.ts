import { customProvider } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { config } from '../server/lib/config.ts'
import type { RawVisionOutput } from '../server/lib/vision/vision.ts'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

/** Makes the configured vision model answer every call with `verdict`, or fail when it is null. */
export function setVisionVerdict(verdict: RawVisionOutput | null): void {
  const model = new MockLanguageModelV4({
    modelId: config.visionModel,
    doGenerate: async () => {
      if (!verdict) throw new Error('vision unavailable')
      return { content: [{ type: 'text' as const, text: JSON.stringify(verdict) }], finishReason: { unified: 'stop' as const, raw: undefined }, usage, warnings: [] }
    },
  })
  globalThis.AI_SDK_DEFAULT_PROVIDER = customProvider({ languageModels: { [config.visionModel]: model } })
}
