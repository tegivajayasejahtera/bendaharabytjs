export function formatMoney(amount: number, code: string, opts?: { sign?: boolean; compact?: boolean }): string;
export function formatCompact(idrMinor: number): string;
export function formatDate(d: string, opts?: { short?: boolean }): string;
export function formatMonth(m: string, opts?: { short?: boolean }): string;
