// @ts-check
/**
 * Default categories seeded at ledger creation (SPEC §4.7).
 * Pure ESM, no Node/DOM APIs; also imported by the wizard via $domain.
 * @typedef {{key: string, kind: string, name: string, icon: string, colour: string, system_key?: string|null, budget_group?: string|null, children: string[]}} CategorySeed
 */

/** @type {CategorySeed[]} */
export const DEFAULT_CATEGORIES = [
  { key: "makan", kind: "expense", name: "Makan & Minum", icon: "utensils", colour: "cat-1", budget_group: "need", children: ["Makan di luar", "Jajan & Kopi"] },
  { key: "belanja_dapur", kind: "expense", name: "Belanja Dapur", icon: "shopping-basket", colour: "cat-2", budget_group: "need", children: ["Pasar", "Supermarket"] },
  { key: "transportasi", kind: "expense", name: "Transportasi", icon: "car", colour: "cat-3", budget_group: "need", children: ["Bensin", "Parkir & Tol", "Ojek online", "Servis kendaraan"] },
  { key: "tagihan", kind: "expense", name: "Tagihan & Utilitas", icon: "zap", colour: "cat-4", budget_group: "need", children: ["Listrik", "Air", "Internet", "Pulsa & Data", "Gas"] },
  { key: "rumah", kind: "expense", name: "Rumah", icon: "home", colour: "cat-5", budget_group: "need", children: ["Sewa", "Perbaikan", "Iuran lingkungan", "Kebersihan"] },
  { key: "kesehatan", kind: "expense", name: "Kesehatan", icon: "heart-pulse", colour: "cat-6", budget_group: "need", children: ["Obat", "Dokter", "BPJS"] },
  { key: "pendidikan", kind: "expense", name: "Pendidikan", icon: "graduation-cap", colour: "cat-7", budget_group: "need", children: [] },
  { key: "keluarga", kind: "expense", name: "Keluarga & Anak", icon: "baby", colour: "cat-8", budget_group: "need", children: [] },
  { key: "pakaian", kind: "expense", name: "Pakaian & Perawatan", icon: "shirt", colour: "cat-9", budget_group: "want", children: ["Pakaian", "Salon & Perawatan"] },
  { key: "hiburan", kind: "expense", name: "Hiburan & Liburan", icon: "palmtree", colour: "cat-10", budget_group: "want", children: ["Langganan digital", "Liburan"] },
  { key: "sosial", kind: "expense", name: "Sosial & Ibadah", icon: "hand-heart", colour: "cat-1", budget_group: "want", children: ["Kondangan", "Donasi", "Upacara"] },
  { key: "asuransi", kind: "expense", name: "Asuransi", icon: "shield", colour: "cat-3", budget_group: "need", children: [] },
  { key: "tabungan", kind: "expense", name: "Tabungan & Investasi", icon: "target", colour: "cat-2", budget_group: "saving", children: [] },
  { key: "fee", kind: "expense", name: "Biaya Admin & Bunga", icon: "percent", colour: "cat-0", system_key: "fee", budget_group: "need", children: [] },
  { key: "lain_lain", kind: "expense", name: "Lain-lain", icon: "circle-ellipsis", colour: "cat-0", system_key: "other_expense", budget_group: "want", children: [] },
  { key: "gaji", kind: "income", name: "Gaji", icon: "briefcase", colour: "cat-2", children: [] },
  { key: "usaha", kind: "income", name: "Usaha", icon: "store", colour: "cat-7", children: [] },
  { key: "bonus", kind: "income", name: "Bonus & THR", icon: "gift", colour: "cat-4", children: [] },
  { key: "bunga", kind: "income", name: "Bunga & Hasil", icon: "trending-up", colour: "cat-3", children: [] },
  { key: "pemasukan_lain", kind: "income", name: "Pemasukan Lain", icon: "circle-plus", colour: "cat-0", system_key: "other_income", children: [] },
];
