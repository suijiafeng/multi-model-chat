import type { BaseProvider } from './base';
import { OpenAIProvider } from './openai';
import { BackendProvider } from './backend';

class ProviderRegistry {
  private readonly providers: Record<string, BaseProvider>;

  constructor() {
    this.providers = {
      custom: new OpenAIProvider(),
      backend: new BackendProvider(),
    };
  }

  getProvider(name: string): BaseProvider {
    return this.providers[name] || this.providers.backend;
  }
}

export const providerRegistry = new ProviderRegistry();
