// Types for server/src/domain/v3-finance.js (shared domain module).
export interface Period { start: string; end: string; monthKey: string; days: number; elapsedDays: number; remainingDays: number; daysAfterToday: number }
export function periodFor(date: string, startDay?: number): Period;
export function cycleMonthKey(date: string, startDay?: number): string;
export function budgetMonthCycle(ctx: any, monthKey: string, startDay: number, alertPct?: number): any;
export function rangeTotals(txs: any[], from: string, to: string): { income: number; expense: number; net: number; savingsRate: number };
export function split503020(income: number): { need: number; want: number; saving: number; income: number };
export function safeToSpend(input: any): any;
export function budgetGroups(budgetSummary: any, categories: any[], txs: any[], from: string, to: string): any;
export function healthScore(input: any): any;
export function assetValue(a: any, today: string): { value: number; family_value: number; elapsed_months: number; share: number };
