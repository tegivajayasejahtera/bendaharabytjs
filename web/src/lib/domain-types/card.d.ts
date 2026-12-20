export function cardBill(account: any, txs: any[], cardStatements: any[], today: string): {
  lastClose: string | null; prevClose: string | null; dueDate: string | null; statementAmount: number; paid: number; outstanding: number;
  minPayment: number; unbilled: number; available: number | null; status: 'lunas' | 'telat' | 'belum' | 'tanpa_tagihan';
};
export function groupLimit(cards: any[]): number;
export function groupUsage(cards: any[], txs: any[], today: string): {
  limit: number; used: number; available: number; overLimit: boolean;
  perCard: { account_id: string; name: string; outstanding: number }[];
};
export function groupBill(cards: any[], txs: any[], cardStatements: any[], today: string): {
  limit: number; used: number; available: number; statementAmount: number; paid: number; outstanding: number;
  dueDate: string | null; lastClose: string | null; status: 'lunas' | 'telat' | 'belum_lunas' | 'tanpa_tagihan'; carried: number;
  perCard: { account_id: string; name: string; statementAmount: number; used: number; paid: number }[];
};
