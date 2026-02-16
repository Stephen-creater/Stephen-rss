// ===== Raw content from any platform =====
export interface RawContentItem {
  id: string;
  platform: 'twitter' | 'youtube' | 'bilibili';
  author: string;
  authorHandle: string;
  content: string;
  url: string;
  publishedAt: Date;
  mediaType: 'text' | 'video' | 'thread';
  engagement?: {
    likes?: number;
    retweets?: number;
    views?: number;
  };
}

// ===== After AI filtering =====
export interface FilteredItem extends RawContentItem {
  qualityScore: number;
  filterReason?: string;
  kept: boolean;
}

// ===== After PM synthesis =====
export interface SynthesizedInsight {
  title: string;
  summary: string;
  whyItMatters: string;
  myOpportunity: string;
  sources: FilteredItem[];
  tags: string[];
}

// ===== Full daily report =====
export interface DailyReport {
  date: string;
  generatedAt: Date;
  insights: SynthesizedInsight[];
  stats: {
    totalScraped: number;
    afterFilter: number;
    insightCount: number;
    platformBreakdown: Record<string, number>;
  };
}

// ===== Scraper interface =====
export interface IScraper {
  platform: string;
  scrape(targets: SourceTarget[]): Promise<RawContentItem[]>;
}

// ===== Source config entry =====
export interface SourceTarget {
  platform: string;
  name: string;
  handle: string;
  url?: string;
  priority?: 'high' | 'normal';
}

// ===== App config =====
export interface AppConfig {
  sources: {
    twitter: SourceTarget[];
    youtube: SourceTarget[];
    bilibili: SourceTarget[];
  };
  settings: {
    qualityThreshold: number;
    maxItemsPerSource: number;
    synthesisModel: string;
    filterModel: string;
    outputDir: string;
  };
}
