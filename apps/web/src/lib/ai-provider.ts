import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';

export type AiProviderMode = 'local_gateway' | 'vercel_gateway' | 'deterministic_fallback';

export function getAiModelId(tier: 'free' | 'paid'): string {
  if (tier === 'free') {
    return process.env.FREE_PROFILE_MODEL?.trim() || 'google/gemini-3.5-flash-lite';
  }
  return process.env.PAID_REPORT_MODEL?.trim() || 'google/gemini-3.5-flash-lite';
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
export function detectStructuredOutputsSupport(baseURL: string): boolean {
  const override = process.env.AI_SUPPORTS_STRUCTURED_OUTPUTS?.trim().toLowerCase();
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

/**
 * Resolves the active LanguageModel for AI SDK v7 generateText():
 * 1. If AI_GATEWAY_BASE_URL is set -> OpenAI-compatible endpoint (DeepSeek, Gemini OpenAI, LiteLLM, Ollama, vLLM, etc.)
 * 2. Else if AI_GATEWAY_API_KEY is set -> Vercel AI Gateway string model identifier
 * 3. Else -> null (caller uses zero-cost deterministic EN/ZH templates)
 */
export function resolveLanguageModel(tier: 'free' | 'paid'): ResolvedLanguageModel | null {
  const mode = getAiProviderMode();
  if (mode === 'deterministic_fallback') {
    return null;
  }

  const modelId = getAiModelId(tier);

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
