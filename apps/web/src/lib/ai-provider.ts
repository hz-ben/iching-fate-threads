import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { ReportProductType } from './products';

export type AiProviderMode = 'local_gateway' | 'vercel_gateway' | 'deterministic_fallback';
export type AiModelTier = 'free' | 'paid' | 'paid_core' | 'paid_appendix';

export function getAiModelId(tier: AiModelTier): string {
  if (tier === 'free') {
    return process.env.FREE_PROFILE_MODEL?.trim() || 'google/gemini-3.5-flash-lite';
  }
  const basePaid = process.env.PAID_REPORT_MODEL?.trim() || 'google/gemini-3.5-flash-lite';
  if (tier === 'paid_core') {
    return process.env.PAID_CORE_CHAPTER_MODEL?.trim() || basePaid;
  }
  if (tier === 'paid_appendix') {
    return process.env.PAID_APPENDIX_MODEL?.trim() || basePaid;
  }
  return basePaid;
}

/**
 * Chapter-level hybrid routing (P1-1):
 * - High-impression core chapters (Natal Ch1-3, Timing Ch2-4) route to `paid_core`
 *   (falls back seamlessly to `PAID_REPORT_MODEL` when `PAID_CORE_CHAPTER_MODEL` is unset).
 * - Method/checklist appendices (Natal Ch7, Timing Ch5) route to `paid_appendix`
 *   (falls back seamlessly to `PAID_REPORT_MODEL` when `PAID_APPENDIX_MODEL` is unset).
 */
export function resolvePaidChapterTier(
  productType: ReportProductType,
  chapter: number,
): Exclude<AiModelTier, 'free'> {
  if (productType === 'timing_almanac') {
    if (chapter === 2 || chapter === 3 || chapter === 4) return 'paid_core';
    if (chapter === 5) return 'paid_appendix';
    return 'paid';
  }
  if (chapter === 1 || chapter === 2 || chapter === 3) return 'paid_core';
  if (chapter === 7) return 'paid_appendix';
  return 'paid';
}

export function getAiProviderMode(): AiProviderMode {
  if (process.env.AI_GATEWAY_BASE_URL?.trim()) {
    return 'local_gateway';
  }
  if (process.env.AI_GATEWAY_API_KEY?.trim()) {
    return 'vercel_gateway';
  }
  return 'deterministic_fallback';
}

/**
 * Determines whether the OpenAI-compatible baseURL supports `response_format: { type: "json_schema" }`.
 * - DeepSeek & generic proxies require `false` (`json_object` + prompt field contract).
 * - Google Gemini OpenAI endpoint & OpenAI official support `true` (`json_schema`).
 * - Override explicitly via AI_SUPPORTS_STRUCTURED_OUTPUTS=true|false.
 */
export function detectStructuredOutputsSupport(
  baseURL: string,
  overrideRaw?: string | null,
): boolean {
  const raw =
    overrideRaw === undefined ? process.env.AI_SUPPORTS_STRUCTURED_OUTPUTS : overrideRaw ?? undefined;
  const override = raw?.trim().toLowerCase();
  if (override === 'true' || override === '1') return true;
  if (override === 'false' || override === '0') return false;

  try {
    const host = new URL(baseURL).hostname.toLowerCase();
    if (host === 'generativelanguage.googleapis.com' || host === 'api.openai.com') {
      return true;
    }
  } catch {
    // Malformed URL falls back to safest universal mode
  }
  return false;
}

export interface ResolvedLanguageModel {
  model: LanguageModel;
  modelId: string;
  mode: Exclude<AiProviderMode, 'deterministic_fallback'>;
  supportsStructuredOutputs?: boolean;
}

function buildResolvedModel(modelId: string, mode: Exclude<AiProviderMode, 'deterministic_fallback'>): ResolvedLanguageModel {
  if (mode === 'local_gateway') {
    const baseURL = process.env.AI_GATEWAY_BASE_URL!.trim().replace(/\/$/, '');
    const apiKey = process.env.AI_GATEWAY_API_KEY?.trim() || 'local-dev-key';
    const supportsStructuredOutputs = detectStructuredOutputsSupport(baseURL);
    const provider = createOpenAICompatible({
      name: 'local-ai-gateway',
      baseURL,
      apiKey,
      supportsStructuredOutputs,
    });
    return {
      model: provider.chatModel(modelId),
      modelId,
      mode: 'local_gateway',
      supportsStructuredOutputs,
    };
  }

  return {
    model: modelId,
    modelId,
    mode: 'vercel_gateway',
  };
}

/**
 * Resolves the active LanguageModel for AI SDK v7 generateText():
 * 1. If AI_GATEWAY_BASE_URL is set -> OpenAI-compatible endpoint (DeepSeek, Gemini OpenAI, LiteLLM, Ollama, vLLM, etc.)
 * 2. Else if AI_GATEWAY_API_KEY is set -> Vercel AI Gateway string model identifier
 * 3. Else -> null (caller uses zero-cost deterministic EN/ZH templates)
 */
export function resolveLanguageModel(tier: AiModelTier): ResolvedLanguageModel | null {
  const mode = getAiProviderMode();
  if (mode === 'deterministic_fallback') {
    return null;
  }
  return buildResolvedModel(getAiModelId(tier), mode);
}

/**
 * Resolves the backup LLM model used when the primary model fails due to upstream
 * 503/429/404/timeout errors.
 *
 * Supports two modes:
 * 1. Cross-provider fallback: set `AI_FALLBACK_BASE_URL` + `AI_FALLBACK_API_KEY` + `AI_FALLBACK_MODEL`
 *    (e.g. DeepSeek `https://api.deepseek.com/v1` + `deepseek-chat` backing up Gemini).
 * 2. Same-provider fallback: omit `AI_FALLBACK_BASE_URL`; falls back to `AI_FALLBACK_MODEL` -> `FREE_PROFILE_MODEL`
 *    on the primary gateway (unless identical to `primaryModelId`).
 */
export function resolveFallbackLanguageModel(primaryModelId: string): ResolvedLanguageModel | null {
  const fallbackBaseURL = process.env.AI_FALLBACK_BASE_URL?.trim().replace(/\/$/, '');
  if (fallbackBaseURL) {
    const fallbackApiKey = process.env.AI_FALLBACK_API_KEY?.trim();
    const isLocalHost = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(fallbackBaseURL);
    if (!fallbackApiKey && !isLocalHost) {
      return null;
    }
    const fallbackModelId =
      process.env.AI_FALLBACK_MODEL?.trim() ||
      (fallbackBaseURL.toLowerCase().includes('deepseek') ? 'deepseek-chat' : getAiModelId('free'));
    const supportsStructuredOutputs = detectStructuredOutputsSupport(
      fallbackBaseURL,
      process.env.AI_FALLBACK_SUPPORTS_STRUCTURED_OUTPUTS ?? null,
    );
    const provider = createOpenAICompatible({
      name: 'fallback-ai-gateway',
      baseURL: fallbackBaseURL,
      apiKey: fallbackApiKey || 'local-dev-key',
      supportsStructuredOutputs,
    });
    return {
      model: provider.chatModel(fallbackModelId),
      modelId: fallbackModelId,
      mode: 'local_gateway',
      supportsStructuredOutputs,
    };
  }

  const mode = getAiProviderMode();
  if (mode === 'deterministic_fallback') {
    return null;
  }
  const fallbackModelId = process.env.AI_FALLBACK_MODEL?.trim() || getAiModelId('free');
  if (!fallbackModelId || fallbackModelId === primaryModelId) {
    return null;
  }
  return buildResolvedModel(fallbackModelId, mode);
}

/**
 * Identifies upstream provider/network errors (503 high demand, 429 quota, 404 deprecated,
 * timeouts, socket resets, AI SDK APICallError/RetryError) that warrant falling back to the backup LLM model.
 */
export function isRetryableUpstreamModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (
    msg.startsWith('Follow-up validator failed:') ||
    msg.startsWith('Validator failed on ') ||
    msg.startsWith('Timing validator failed on ') ||
    msg.startsWith('Empty LLM output')
  ) {
    return false;
  }

  // Inspect structured AI SDK error fields (APICallError / RetryError / cause) because
  // err.message often contains only the provider prose without the numeric HTTP status code.
  const inspectable = [
    err,
    (err as { lastError?: unknown } | null)?.lastError,
    (err as { cause?: unknown } | null)?.cause,
  ];
  for (const item of inspectable) {
    if (!item || typeof item !== 'object') continue;
    const status = (item as { statusCode?: unknown; status?: unknown }).statusCode ??
      (item as { status?: unknown }).status;
    if (
      typeof status === 'number' &&
      (status === 404 || status === 408 || status === 429 || status >= 500)
    ) {
      return true;
    }
    const name = (item as { name?: unknown }).name;
    if (
      typeof name === 'string' &&
      /(APICallError|RetryError|AbortError|TimeoutError)/i.test(name)
    ) {
      return true;
    }
  }

  return /(503|429|404|500|502|504|Service Unavailable|high demand|no longer available|not found|overloaded|rate limit|quota|timed out|timeout|ECONNRESET|ETIMEDOUT|fetch failed|APICallError)/i.test(
    msg,
  );
}
