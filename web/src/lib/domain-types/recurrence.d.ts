export function occurrences(rule: any, from: string, to: string): string[];
export function dueItems(ctx: { recurring: any[]; accounts: any[]; txs: any[]; cardStatements: any[]; loans: any[] }, today: string, days?: number): { type: 'recurring' | 'card' | 'loan'; ref_id: string; date: string; amount: number; currency: string; title: string; status: string }[];
