import Anthropic from '@anthropic-ai/sdk';

let clientInstance: Anthropic | null = null;

export function getClient(): Anthropic {
  if (!clientInstance) {
    const baseURL = process.env.ANTHROPIC_BASE_URL;
    const apiKey = process.env.ANTHROPIC_AUTH_TOKEN;
    if (!apiKey) throw new Error('ANTHROPIC_AUTH_TOKEN not set in .env');
    clientInstance = new Anthropic({ apiKey, baseURL: baseURL || undefined });
  }
  return clientInstance;
}
