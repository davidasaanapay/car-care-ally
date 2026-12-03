CREATE OR REPLACE VIEW public.shop_fee_ledger WITH (security_invoker = true) AS
WITH c AS (
  SELECT appointments.shop_id,
    to_char(date_trunc('month', appointments.created_at), 'YYYY-MM') AS period,
    count(*) AS n
  FROM appointments
  WHERE appointments.shop_id IS NOT NULL
  GROUP BY 1, 2
), m AS (
  SELECT ap.shop_id,
    to_char(date_trunc('month', a.created_at), 'YYYY-MM') AS period,
    sum(ap.quantity * ap.unit_price) AS sales
  FROM appointment_parts ap JOIN appointments a ON a.id = ap.appointment_id
  GROUP BY 1, 2
)
SELECT s.id AS shop_id,
  s.name AS shop_name,
  s.plan,
  c.period,
  c.n AS appointments_booked,
  s.per_appointment_fee_usd AS fee_per_appointment,
  c.n::numeric * s.per_appointment_fee_usd AS appointment_fees_usd,
  s.monthly_subscription_usd AS subscription_usd,
  c.n::numeric * s.per_appointment_fee_usd + s.monthly_subscription_usd
    + round(COALESCE(m.sales, 0) * s.marketplace_fee_pct / 100, 2) AS total_due_usd,
  COALESCE((SELECT sum(p.amount_usd) FROM shop_fee_payments p WHERE p.shop_id = s.id AND p.period = c.period), 0::numeric) AS paid_usd,
  COALESCE(m.sales, 0) AS marketplace_sales_usd,
  round(COALESCE(m.sales, 0) * s.marketplace_fee_pct / 100, 2) AS marketplace_fees_usd
FROM c
JOIN shops s ON s.id = c.shop_id
LEFT JOIN m ON m.shop_id = c.shop_id AND m.period = c.period;