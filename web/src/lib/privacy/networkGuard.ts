import type { TearSheet } from '@/types/sheet';

export class ConfidentialSheetNetworkBlockedError extends Error {
  readonly code = 'CONFIDENTIAL_NETWORK_BLOCKED';
  constructor(action: string) {
    super(`机密牛皮纸模式下禁止执行网络操作 (${action})`);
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
