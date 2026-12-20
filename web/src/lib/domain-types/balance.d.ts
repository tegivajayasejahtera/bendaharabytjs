export function balance(account: any, txs: any[], date?: string): number;
export function balanceBase(account: any, txs: any[], rates: any[], date?: string): number | null;
export function cashTotal(accounts: any[], txs: any[], rates: any[], date: string): number;
export function assetsTotal(accounts: any[], txs: any[], rates: any[], date: string): number;
export function netWorthSeries(accounts: any[], txs: any[], rates: any[], today: string, months?: number): { date: string; assets: number; liabilities: number; net: number }[];
