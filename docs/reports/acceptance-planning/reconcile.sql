WITH money AS (
  SELECT related_task_id AS id,
         SUM(-amount) FILTER (WHERE entry_type='ESCROW_FREEZE') AS frozen,
         COALESCE(SUM(amount) FILTER (WHERE entry_type='REFUND'),0) AS returned,
         COALESCE(SUM(amount) FILTER (WHERE entry_type='AI_REVIEW_FEE'),0) AS review_paid,
         COUNT(*) FILTER (WHERE entry_type='ESCROW_FREEZE') AS freezes
  FROM ledger_entries GROUP BY related_task_id
)
SELECT t.id, t.title, t.contract->>'template' AS template,
       t.status, t.resolution, ar.ruling_category, ar.decisive,
       m.frozen, m.returned, m.review_paid, m.freezes, s.net, s.commission,
       ar.verdicts IS NULL OR (SELECT jsonb_agg(x->'criterion' ORDER BY ord)
          FROM jsonb_array_elements(ar.verdicts) WITH ORDINALITY v(x,ord))=t.contract#>'{aiReview,criteria}' AS criteria_equal,
       m.frozen-m.returned=s.net+s.commission+m.review_paid AS balanced,
       COALESCE((t.contract#>>'{aiReview,fee}')::numeric,0)=m.review_paid AS fee_equal,
       EXISTS (SELECT FROM jsonb_array_elements(av.offer->'terms') o
         WHERE o->>'template'=t.contract->>'template' AND o->>'version'=t.contract->>'version')
         AND (ar.task_id IS NULL OR av.offer->>'acceptsAiReview'='true') AS offer_consented,
       (SELECT count(*) FROM reputation_events r WHERE r.task_id=t.id) AS reputation_events,
       (SELECT count(*) FROM receipts r WHERE r.task_id=t.id) AS receipts
FROM tasks t LEFT JOIN settlements s ON s.task_id=t.id
LEFT JOIN ai_reviews ar ON ar.task_id=t.id
LEFT JOIN agent_versions av ON av.id=t.agent_version_id
LEFT JOIN money m ON m.id=t.id ORDER BY t.gmt_create;
