-- Classify existing @handle identities as 'handle' and stage unconfirmed standalone @handles as 'unreviewed'
-- so social media brand/account handles (e.g. @xprize) don't pollute Top People until confirmed or moved to Tags.

-- 1. Upgrade person_identities rows starting with '@' from 'name' to 'handle' where no conflict exists
UPDATE person_identities
SET identifier_type = 'handle'
WHERE identifier_type = 'name'
  AND raw_value LIKE '@%'
  AND raw_value NOT LIKE '% %'
  AND NOT EXISTS (
      SELECT 1 FROM person_identities existing
      WHERE existing.identifier_type = 'handle'
        AND existing.normalized_value = person_identities.normalized_value
        AND existing.source_platform = person_identities.source_platform
  );

-- 2. Upgrade item_people rows starting with '@' from 'name' to 'handle' where no conflict exists
UPDATE item_people
SET identifier_type = 'handle'
WHERE identifier_type = 'name'
  AND raw_label LIKE '@%'
  AND raw_label NOT LIKE '% %'
  AND NOT EXISTS (
      SELECT 1 FROM item_people existing
      WHERE existing.item_id = item_people.item_id
        AND existing.normalized_label = item_people.normalized_label
        AND existing.identifier_type = 'handle'
        AND existing.role = item_people.role
        AND existing.source = item_people.source
  );

-- 3. Move unconfirmed standalone @handle people to 'unreviewed' (preserve anyone manually edited/enriched)
UPDATE people
SET status = 'unreviewed'
WHERE status = 'active'
  AND is_primary_user = 0
  AND display_name LIKE '@%'
  AND display_name NOT LIKE '% %'
  AND relationship = ''
  AND notes = ''
  AND birth_date IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM person_identities pi
      WHERE pi.person_id = people.id
        AND pi.confidence = 'manual'
  );
