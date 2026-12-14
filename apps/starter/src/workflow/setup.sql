-- Run as the database operator. Expose only public through the Data API.
BEGIN;
CREATE SCHEMA IF NOT EXISTS ea_reviews;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ea_review_user') THEN
    CREATE ROLE ea_review_user NOLOGIN;
  END IF;
END $$;

-- A viewer can call the Data API directly. Match JS string length and trim
-- semantics so one malformed submission cannot break the reviewer's queue.
CREATE OR REPLACE FUNCTION ea_reviews.valid_text(value text, max_length int, trimmed boolean)
  RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT length(regexp_replace(value, '[\U00010000-\U0010FFFF]', 'xx', 'g')) BETWEEN 1 AND max_length
    AND (NOT trimmed OR value = btrim(value,
      E' \t\n\r\f\013\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF'))
$$;

CREATE TABLE IF NOT EXISTS ea_reviews.reviewers (
  label text PRIMARY KEY CHECK (ea_reviews.valid_text(label, 60, true)),
  role_name name UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS ea_reviews.requests (
  id uuid PRIMARY KEY CHECK (substr(id::text, 15, 1) = '4' AND substr(id::text, 20, 1) IN ('8','9','a','b')),
  subject text NOT NULL CHECK (ea_reviews.valid_text(subject, 120, true)),
  group_key text CHECK (ea_reviews.valid_text(group_key, 1024, false)),
  requester name NOT NULL DEFAULT current_user,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewer text NOT NULL,
  reviewer_role name NOT NULL CHECK (reviewer_role <> requester),
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Approved', 'Returned')),
  decided_at timestamptz,
  CHECK ((status = 'Open') = (decided_at IS NULL))
);
CREATE INDEX IF NOT EXISTS requests_owner ON ea_reviews.requests (requester, submitted_at DESC);
CREATE INDEX IF NOT EXISTS requests_assignee ON ea_reviews.requests (reviewer_role, submitted_at DESC);

CREATE OR REPLACE FUNCTION ea_reviews.stamp_decision() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.decided_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER stamp_decision BEFORE UPDATE ON ea_reviews.requests
  FOR EACH ROW EXECUTE FUNCTION ea_reviews.stamp_decision();

ALTER TABLE ea_reviews.requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_reviews.requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS participants ON ea_reviews.requests;
DROP POLICY IF EXISTS submission ON ea_reviews.requests;
DROP POLICY IF EXISTS decision ON ea_reviews.requests;

CREATE POLICY participants ON ea_reviews.requests FOR SELECT USING (
  requester = current_user OR
  (reviewer_role = current_user AND EXISTS (
    SELECT FROM ea_reviews.reviewers WHERE role_name = current_user
  ))
);
CREATE POLICY submission ON ea_reviews.requests FOR INSERT WITH CHECK (
  requester = current_user AND status = 'Open' AND EXISTS (
    SELECT FROM ea_reviews.reviewers r
    WHERE r.label = requests.reviewer AND r.role_name = requests.reviewer_role
  )
);
CREATE POLICY decision ON ea_reviews.requests FOR UPDATE USING (
  reviewer_role = current_user AND status = 'Open' AND EXISTS (
    SELECT FROM ea_reviews.reviewers WHERE role_name = current_user
  )
) WITH CHECK (reviewer_role = current_user AND status IN ('Approved', 'Returned'));

CREATE OR REPLACE VIEW ea_reviews.visible WITH (security_invoker = true) AS
SELECT id, submitted_at, jsonb_build_object(
  'id', id, 'subject', subject, 'groupKey', group_key, 'reviewer', reviewer, 'status', status,
  'audit', jsonb_build_object('requester', requester, 'submittedAt', submitted_at,
    'decidedAt', decided_at, 'assignedToMe', reviewer_role = current_user)
) AS ticket FROM ea_reviews.requests;

CREATE OR REPLACE FUNCTION public.ea_review_queue() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY INVOKER AS $$
  SELECT jsonb_build_object(
    'reviewers', COALESCE((SELECT jsonb_agg(label ORDER BY label)
      FROM ea_reviews.reviewers WHERE role_name <> current_user), '[]'),
    'tickets', COALESCE((SELECT jsonb_agg(ticket ORDER BY submitted_at DESC, id DESC)
      FROM ea_reviews.visible), '[]')
  ) WHERE row_security_active('ea_reviews.requests')
$$;

-- One RPC is one transaction. A lost response can be reconciled by replaying
-- the same UUID or terminal decision and comparing the committed ticket.
CREATE OR REPLACE FUNCTION public.ea_review_save(change jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  target uuid := (change->>'id')::uuid;
BEGIN
  IF NOT row_security_active('ea_reviews.requests') THEN
    RAISE insufficient_privilege;
  END IF;
  IF change->>'_tag' = 'Submit' THEN
    INSERT INTO ea_reviews.requests(id, subject, group_key, reviewer, reviewer_role)
      SELECT target, change->>'subject', change->>'groupKey', label, role_name
      FROM ea_reviews.reviewers WHERE label = change->>'reviewer' AND role_name <> current_user
      ON CONFLICT (id) DO NOTHING;
  ELSIF change->>'_tag' = 'Decide' THEN
    UPDATE ea_reviews.requests SET status = change->>'status'
      WHERE id = target AND status = 'Open';
  ELSE
    RAISE invalid_parameter_value;
  END IF;
  RETURN (SELECT ticket FROM ea_reviews.visible WHERE id = target);
END $$;

GRANT USAGE ON SCHEMA public, ea_reviews TO ea_review_user;
GRANT SELECT ON ea_reviews.reviewers, ea_reviews.visible TO ea_review_user;
GRANT SELECT, INSERT (id, subject, group_key, reviewer, reviewer_role),
  UPDATE (status) ON ea_reviews.requests TO ea_review_user;
REVOKE EXECUTE ON FUNCTION public.ea_review_queue(), public.ea_review_save(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ea_review_queue(), public.ea_review_save(jsonb) TO ea_review_user;
NOTIFY pgrst, 'reload schema';
COMMIT;
