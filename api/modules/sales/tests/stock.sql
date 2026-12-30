SELECT s.business_id AS vente, s.stock,
       CAST(COUNT(r.id) AS integer) AS reservations,
       string_agg(r.user_id, ', ') AS clients
FROM sales s
LEFT JOIN reservations r ON r.sale_id = s.business_id
GROUP BY s.business_id, s.stock
ORDER BY s.business_id;
