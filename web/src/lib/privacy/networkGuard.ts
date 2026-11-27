import type { TearSheet } from '@/types/sheet';

export class ConfidentialSheetNetworkBlockedError extends Error {
  readonly code = 'CONFIDENTIAL_NETWORK_BLOCKED';
  constructor(action: string) {
    super(`私密活页硬阻断生效：「机密牛皮纸」模式下已从代码层禁止执行网络操作 (${action})`);
    this.name = 'ConfidentialSheetNetworkBlockedError';
  }
}

export function isConfidentialSheet(sheetOrStock: TearSheet | string): boolean {
  const stock = typeof sheetOrStock === 'string' ? sheetOrStock : sheetOrStock.stock;
  return stock === 'confidential_kraft';
}

export function assertSheetAllowsNetwork(sheetOrStock: TearSheet | string, action: string): void {
  if (isConfidentialSheet(sheetOrStock)) {
    throw new ConfidentialSheetNetworkBlockedError(action);
  }
}
