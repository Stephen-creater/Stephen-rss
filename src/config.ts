import { readFileSync } from 'fs';
import { parse as parseYaml } from 'yaml';
import { config as loadEnv } from 'dotenv';
import type { AppConfig, SourceTarget } from './types.js';

loadEnv();

export function loadConfig(configPath = 'config/sources.yaml'): AppConfig {
  const raw = readFileSync(configPath, 'utf-8');
  const parsed = parseYaml(raw);

  const mapSources = (list: any[], platform: string): SourceTarget[] =>
    (list ?? []).map((s: any) => ({
      platform,
      name: s.name,
      handle: s.handle,
      url: s.url,
      priority: s.priority ?? 'normal',
    }));

  return {
    sources: {
      twitter: mapSources(parsed.sources?.twitter, 'twitter'),
      youtube: mapSources(parsed.sources?.youtube, 'youtube'),
      bilibili: mapSources(parsed.sources?.bilibili, 'bilibili'),
    },
    settings: {
      qualityThreshold: Number(process.env.QUALITY_THRESHOLD ?? parsed.settings?.qualityThreshold ?? 40),
      maxItemsPerSource: parsed.settings?.maxItemsPerSource ?? 20,
      synthesisModel: process.env.SYNTHESIS_MODEL ?? parsed.settings?.synthesisModel ?? 'claude-sonnet-4-20250514',
      filterModel: process.env.FILTER_MODEL ?? parsed.settings?.filterModel ?? 'claude-sonnet-4-20250514',
      outputDir: parsed.settings?.outputDir ?? './output',
    },
  };
}
