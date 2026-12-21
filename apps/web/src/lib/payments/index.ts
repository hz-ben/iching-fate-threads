import { creemPaymentProvider } from './providers/creem';
import { demoPaymentProvider } from './providers/demo';
import { paddlePaymentProvider } from './providers/paddle';
import { stripePaymentProvider } from './providers/stripe';
import type { PaymentProvider, PaymentProviderName } from './types';

export function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

export function isPaymentProviderName(val: string): val is PaymentProviderName {
  return val === 'paddle' || val === 'creem' || val === 'stripe' || val === 'demo';
}

export function getPaymentProvider(name: PaymentProviderName): PaymentProvider {
  if (name === 'paddle') return paddlePaymentProvider;
  if (name === 'creem') return creemPaymentProvider;
  if (name === 'stripe') return stripePaymentProvider;
  if (name === 'demo') return demoPaymentProvider;
  throw new Error(`Unsupported payment provider: ${String(name)}`);
}

export function getDefaultPaymentProvider(): PaymentProvider {
  const configured = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (configured) {
    if (!isPaymentProviderName(configured)) {
      throw new Error(`Invalid PAYMENT_PROVIDER value: ${configured}`);
    }
    if (configured === 'demo' && process.env.NODE_ENV === 'production') {
      throw new Error('PAYMENT_PROVIDER=demo is forbidden in production.');
    }
    return getPaymentProvider(configured);
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('PAYMENT_PROVIDER must be explicitly set to paddle, creem, or stripe in production.');
  }
  if (process.env.PADDLE_API_KEY?.trim()) {
    return paddlePaymentProvider;
  }
  if (process.env.CREEM_API_KEY?.trim()) {
    return creemPaymentProvider;
  }
  if (process.env.STRIPE_SECRET_KEY?.trim()) {
    return stripePaymentProvider;
  }
  return demoPaymentProvider;
}
