export function schedule(loan: any, txs: any[], today: string): { k: number; dueDate: string; instalment: number; principal: number; interest: number; balanceAfter: number; status: string; paidTxId: string | null }[];
export function splitPayment(loan: any, k: number, amount: number): { principal: number; interest: number };
export function remaining(loan: any, account: any, txs: any[]): number;
