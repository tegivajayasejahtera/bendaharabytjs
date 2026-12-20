-- Migration 003: shared credit-limit pool (2026-12-11).
-- The example user owns three BCA cards (Mastercard Globe, UnionPay, KKI) that share ONE Rp 5.000.000 limit,
-- one combined monthly statement and one payment. Cards with the same non-empty limit_group
-- share a limit pool; NULL keeps the per-card behaviour of every existing account.
ALTER TABLE accounts ADD COLUMN limit_group TEXT;
