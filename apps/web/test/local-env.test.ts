import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getSandboxRoute } from '../src/app/api/dev/sandbox/route';
import { getDb, getDbDriverMode } from '../src/db/client';
import {
  detectStructuredOutputsSupport,
  getAiProviderMode,
  resolveLanguageModel,
} from '../src/lib/ai-provider';
import { __resetEmailLogsForTests } from '../src/lib/email';
import { __resetMemoryStoreForTests } from '../src/lib/store';
import { __resetCommercialMemoryForTests } from '../src/lib/store-commercial';

describe('Local Environment & Dual-Driver Adapters', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_DRIVER;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.FREE_PROFILE_MODEL;
    delete process.env.PAID_REPORT_MODEL;
    delete process.env.AI_SUPPORTS_STRUCTURED_OUTPUTS;
    delete process.env.ENABLE_LOCAL_DEV_SANDBOX;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...savedEnv };
  });

  it('Resolves AI provider priority (local_gateway > vercel_gateway > deterministic_fallback)', () => {
    expect(getAiProviderMode()).toBe('deterministic_fallback');
    expect(resolveLanguageModel('free')).toBeNull();

    process.env.AI_GATEWAY_API_KEY = 'vck_test_123';
    expect(getAiProviderMode()).toBe('vercel_gateway');
    const vercelModel = resolveLanguageModel('paid');
    expect(vercelModel?.mode).toBe('vercel_gateway');
    expect(vercelModel?.modelId).toBe('google/gemini-3.5-flash-lite');

    process.env.AI_GATEWAY_BASE_URL = 'http://127.0.0.1:4000/v1/';
    process.env.FREE_PROFILE_MODEL = 'qwen2.5-14b-instruct';
    expect(getAiProviderMode()).toBe('local_gateway');
    const localModel = resolveLanguageModel('free');
    expect(localModel?.mode).toBe('local_gateway');
    expect(localModel?.modelId).toBe('qwen2.5-14b-instruct');
    expect(localModel?.supportsStructuredOutputs).toBe(false);
    expect(typeof localModel?.model).toBe('object');
  });

  it('Auto-detects structured-output support across DeepSeek, Gemini, OpenAI, and env override', () => {
    expect(detectStructuredOutputsSupport('https://api.deepseek.com/v1')).toBe(false);
    expect(detectStructuredOutputsSupport('https://generativelanguage.googleapis.com/v1beta/openai')).toBe(true);
    expect(detectStructuredOutputsSupport('https://api.openai.com/v1')).toBe(true);
    expect(detectStructuredOutputsSupport('http://127.0.0.1:4000/v1')).toBe(false);

    process.env.AI_SUPPORTS_STRUCTURED_OUTPUTS = 'true';
    expect(detectStructuredOutputsSupport('https://api.deepseek.com/v1')).toBe(true);
    process.env.AI_SUPPORTS_STRUCTURED_OUTPUTS = 'false';
    expect(detectStructuredOutputsSupport('https://generativelanguage.googleapis.com/v1beta/openai')).toBe(false);
  });

  it('Detects PostgreSQL TCP vs Neon HTTP vs in-memory driver mode', () => {
    expect(getDbDriverMode()).toBe('memory');
    expect(getDb()).toBeNull();

    expect(getDbDriverMode('postgresql://localhost:5432/iching_dev')).toBe('postgres_tcp');
    expect(getDbDriverMode('postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb')).toBe(
      'neon_http',
    );
  });

  it('/api/dev/sandbox serves status in dev/test and returns 404 in production', async () => {
    const devRes = await getSandboxRoute();
    expect(devRes.status).toBe(200);
    const body = await devRes.json();
    expect(body.env.dbMode).toBe('memory');
    expect(body.env.aiMode).toBe('deterministic_fallback');

    vi.stubEnv('NODE_ENV', 'production');
    const prodRes = await getSandboxRoute();
    expect(prodRes.status).toBe(404);
  });
});
