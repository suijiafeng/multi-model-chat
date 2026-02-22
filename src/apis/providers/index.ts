import type { BaseProvider } from './base';
import { DemoProvider } from './demo';
import { OpenAIProvider } from './openai';
import { BackendProvider } from './backend';

class ProviderRegistry {
  private readonly providers: Record<string, BaseProvider>;

  constructor() {
    this.providers = {
      demo: new DemoProvider(),
      custom: new OpenAIProvider(),
      backend: new BackendProvider(),
    };
  }

  getProvider(name: string): BaseProvider {
    return this.providers[name] || this.providers.demo;
  }
}

export const providerRegistry = new ProviderRegistry();
