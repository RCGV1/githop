-- Exclude the automated CLA check while retaining the human discussion.
UPDATE org_samples
SET payload = (
  SELECT json_group_array(json(value)) FROM json_each(org_samples.payload)
  WHERE lower(coalesce(json_extract(value,'$.owner'),'')) != 'claassistant'
    AND lower(coalesce(json_extract(value,'$.writer'),'')) != 'claassistant'
)
WHERE state='verified' AND category='discussion' AND lower(payload) LIKE '%"claassistant"%';
--> statement-breakpoint
UPDATE org_samples SET items=json_array_length(payload),
  gain=CAST(gain*json_array_length(payload)/max(items,1) AS INTEGER),
  state=CASE WHEN json_array_length(payload)=0 THEN 'empty' ELSE 'verified' END
WHERE category='discussion' AND state='verified' AND items!=json_array_length(payload);
