// Kaskade Intelligence Hub · connector contracts (Phase 1 design; no adapters implemented yet).
// Adapters run server-side only. Keys come from environment variables, never from client code.

export type ClaimStatus = 'verified_fact' | 'inference' | 'unknown';
export type Confidence = 'high' | 'medium' | 'low';
export type CostTier = 'free' | 'restricted' | 'paid';

export interface SourceMeta {
  key: string;                  // 'sec-edgar' | 'companies-house' | 'wikidata' | 'gdelt' | 'website'
  name: string;
  cost: CostTier;
  authEnvVar?: string;          // name of the env var only
  minIntervalMs: number;        // our throttle
  maxRequestsPerDay: number;
  usageTerms: string;
}

export interface DiscoveryCriteria {
  name?: string; industry?: string; country?: string;
  businessModel?: string; mcc?: string; keywords?: string[];
}

export interface DiscoveredCompany {
  legalName: string; domain?: string; registryId?: string; registrySource: string;
  countryCode?: string; industry?: string; businessModel?: string; mcc?: string;
}

export interface Evidence {
  claim: string; status: ClaimStatus; confidence: Confidence;
  sourceUrl: string; retrievedAt: string; publishedAt?: string; dimension?: string;
}

export interface SourceAdapter {
  meta: SourceMeta;
  /** Search within an approved discovery job. Must stay within the page budget. */
  discover(criteria: DiscoveryCriteria, budget: number): Promise<DiscoveredCompany[]>;
  /** Fetch evidence for one company. Returns facts with source URLs; never infers volumes. */
  research(company: DiscoveredCompany): Promise<Evidence[]>;
}

/** Shared guard every adapter call passes through (implemented in Phase 3). */
export interface RequestGuard {
  checkDailyCap(source: string): Promise<void>;          // throws when the cap is reached
  cached<T>(key: string, ttlHours: number, fn: () => Promise<T>): Promise<T>;
  throttle(source: string, minIntervalMs: number): Promise<void>;
  robotsAllowed(url: string): Promise<boolean>;          // website adapter only
  log(entry: { source: string; action: string; httpStatus?: number; detail?: unknown }): Promise<void>;
}
