import type { AppConfig } from '../config/env.js';
import { FakeEmail } from './email/email.fake.js';
import { EmailClient } from './email/email.real.js';
import type { EmailProvider } from './email/email.provider.js';
import { FakeOpenAI } from './openai/openai.fake.js';
import { OpenAiClient } from './openai/openai.real.js';
import type { OpenAiProvider } from './openai/openai.provider.js';
import { FakePaystack } from './paystack/paystack.fake.js';
import { PaystackClient } from './paystack/paystack.real.js';
import type { PaystackProvider } from './paystack/paystack.provider.js';
import { FakePush } from './push/push.fake.js';
import { PushClient } from './push/push.real.js';
import type { PushProvider } from './push/push.provider.js';
import { FakeSupabaseAdmin } from './supabase/supabase-admin.fake.js';
import { SupabaseAdminClient } from './supabase/supabase-admin.real.js';
import type { SupabaseAdminProvider } from './supabase/supabase-admin.provider.js';

export interface Providers {
  readonly paystack: PaystackProvider;
  readonly openai: OpenAiProvider;
  readonly email: EmailProvider;
  readonly push: PushProvider;
  readonly supabaseAdmin: SupabaseAdminProvider;
}

/**
 * The only place that chooses real or fake providers. NODE_ENV=test always gets
 * fakes (TESTING.md 4), so a test can never reach a third-party service.
 */
export function createProviders(config: AppConfig): Providers {
  if (config.isTest) {
    return {
      paystack: new FakePaystack(config.paystack.secretKey),
      openai: new FakeOpenAI(),
      email: new FakeEmail(),
      push: new FakePush(),
      supabaseAdmin: new FakeSupabaseAdmin(),
    };
  }

  return {
    paystack: new PaystackClient(config.paystack.secretKey),
    openai: new OpenAiClient(config.openai.apiKey ?? '', config.openai.model),
    email: new EmailClient(config.email.resendApiKey ?? '', config.email.from ?? ''),
    push: new PushClient(config.push.subject ?? ''),
    supabaseAdmin: new SupabaseAdminClient(config.supabaseUrl, config.supabaseServiceRoleKey),
  };
}
