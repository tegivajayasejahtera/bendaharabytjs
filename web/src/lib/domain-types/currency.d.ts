export const CURRENCIES: { code: string; exponent: number; name: string }[];
export const POPULAR: string[];
export const BASE_CURRENCY: string;
export function exponent(code: string): number;
export function currency(code: string): { code: string; exponent: number; name: string } | undefined;
