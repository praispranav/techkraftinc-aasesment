-- 200 VIP seats (rows A-E), 500 Front Row seats (rows F-L), 1000 general admission.
INSERT INTO tickets (id, tier, row_label, seat_number, label, price_cents)
SELECT row_number() OVER (ORDER BY r.row_label, n), r.tier, r.row_label, n,
       r.prefix || ' ' || r.row_label || n, r.price
FROM (VALUES ('VIP','VIP','A',28,10000), ('VIP','VIP','B',34,10000), ('VIP','VIP','C',40,10000),
             ('VIP','VIP','D',46,10000), ('VIP','VIP','E',52,10000),
             ('FRONT_ROW','Front Row','F',59,5000), ('FRONT_ROW','Front Row','G',63,5000),
             ('FRONT_ROW','Front Row','H',68,5000), ('FRONT_ROW','Front Row','I',71,5000),
             ('FRONT_ROW','Front Row','J',76,5000), ('FRONT_ROW','Front Row','K',80,5000),
             ('FRONT_ROW','Front Row','L',83,5000))
     AS r(tier, prefix, row_label, seats, price),
     generate_series(1, r.seats) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO tickets (id, tier, row_label, seat_number, label, price_cents)
SELECT 700 + n, 'GA', NULL, n, 'GA ' || n, 1000
FROM generate_series(1, 1000) AS n
ON CONFLICT (id) DO NOTHING;
