-- The lender's prepayment limits, optional (2026-12-06, mortgage what-if): how much can be
-- paid as lump sums in a year, and how far the payment can be raised (percent).
ALTER TABLE loans ADD COLUMN prepay_lump_per_year INTEGER;
ALTER TABLE loans ADD COLUMN prepay_increase_pct REAL;
