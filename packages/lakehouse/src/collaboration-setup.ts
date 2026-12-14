import { Data, Effect } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";
import { commentPage, filterPage } from "./collaboration-pages.js";

export class CollaborationDatabaseConflict extends Data.TaggedError(
  "CollaborationDatabaseConflict",
)<{ readonly application: string }> {
  override get message() {
    return `This database already hosts another collaboration store. Use a dedicated database for ${this.application}.`;
  }
}

const claimDatabase = Effect.fn(function* (
  sql: SqlClient,
  application: string,
) {
  yield* sql`SELECT pg_advisory_xact_lock(58302611)`;
  yield* sql`CREATE SCHEMA IF NOT EXISTS ea_collaboration`;
  yield* sql`CREATE TABLE IF NOT EXISTS ea_collaboration.installation (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    application text NOT NULL CHECK (btrim(application) <> '')
  )`;
  yield* sql`INSERT INTO ea_collaboration.installation (application)
    VALUES (${application}) ON CONFLICT DO NOTHING`;
  const [store] = yield* sql<{ application: string }>`
    SELECT application FROM ea_collaboration.installation`;
  if (store?.application !== application)
    return yield* new CollaborationDatabaseConflict({ application });
});

const installViewers = Effect.fn(function* (sql: SqlClient) {
  yield* sql`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ea_collaborator') THEN
      CREATE ROLE ea_collaborator NOLOGIN;
    END IF;
  END $$`;
  yield* sql`CREATE TABLE IF NOT EXISTS ea_collaboration.viewers (
    role_name name PRIMARY KEY,
    owner_id text NOT NULL UNIQUE CHECK (length(trim(owner_id)) > 0),
    display_name text NOT NULL CHECK (length(trim(display_name)) > 0)
  )`;
  yield* sql`ALTER TABLE ea_collaboration.viewers ENABLE ROW LEVEL SECURITY`;
  yield* sql`DROP POLICY IF EXISTS self ON ea_collaboration.viewers`;
  yield* sql`CREATE POLICY self ON ea_collaboration.viewers FOR SELECT TO ea_collaborator
    USING (role_name = current_user)`;
  yield* sql`CREATE OR REPLACE FUNCTION ea_collaboration.viewer_id() RETURNS text
    LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
      SELECT owner_id FROM ea_collaboration.viewers WHERE role_name = current_user
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION ea_collaboration.author() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
      SELECT jsonb_build_object('name',display_name,'email',role_name)
      FROM ea_collaboration.viewers WHERE role_name = current_user
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION ea_collaboration.require_viewer(target regclass) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
    BEGIN
      IF NOT row_security_active(target) OR ea_collaboration.viewer_id() IS NULL THEN
        RAISE insufficient_privilege;
      END IF;
      RETURN true;
    END $$`;
  yield* sql`CREATE OR REPLACE FUNCTION ea_collaboration.nonblank(value text) RETURNS boolean
    LANGUAGE sql IMMUTABLE STRICT AS $$
      SELECT btrim(value,E' \\t\\n\\r\\f\\013\\u00A0\\u1680\\u2000\\u2001\\u2002\\u2003\\u2004\\u2005\\u2006\\u2007\\u2008\\u2009\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF') <> ''
    $$`;
  // Effect checks string lengths in UTF-16 code units.
  yield* sql`CREATE OR REPLACE FUNCTION ea_collaboration.units(value text) RETURNS int
    LANGUAGE sql IMMUTABLE STRICT AS $$
      SELECT length(regexp_replace(value, '[\\U00010000-\\U0010FFFF]', 'xx', 'g'))
    $$`;
  yield* sql`GRANT USAGE ON SCHEMA public, ea_collaboration TO ea_collaborator`;
  yield* sql`GRANT SELECT ON ea_collaboration.viewers TO ea_collaborator`;
});

const installComments = Effect.fn(function* (sql: SqlClient) {
  yield* sql`CREATE TABLE IF NOT EXISTS ea_collaboration.record_comments (
    id uuid PRIMARY KEY,
    record_id text NOT NULL,
    snapshot jsonb NOT NULL,
    body text NOT NULL CHECK (ea_collaboration.nonblank(body) AND ea_collaboration.units(body) <= 4000),
    author_id text NOT NULL DEFAULT ea_collaboration.viewer_id(),
    author jsonb NOT NULL DEFAULT ea_collaboration.author(),
    created_at timestamptz NOT NULL DEFAULT now()
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS record_comments_listing_idx
    ON ea_collaboration.record_comments (record_id, created_at DESC, id DESC)`;
  yield* sql`ALTER TABLE ea_collaboration.record_comments ENABLE ROW LEVEL SECURITY`;
  yield* sql`DROP POLICY IF EXISTS ea_read ON ea_collaboration.record_comments`;
  yield* sql`DROP POLICY IF EXISTS ea_append ON ea_collaboration.record_comments`;
  yield* sql`CREATE POLICY ea_read ON ea_collaboration.record_comments FOR SELECT TO ea_collaborator
    USING (ea_collaboration.viewer_id() IS NOT NULL)`;
  yield* sql`CREATE POLICY ea_append ON ea_collaboration.record_comments FOR INSERT TO ea_collaborator WITH CHECK (
    author_id = ea_collaboration.viewer_id() AND author = ea_collaboration.author()
    AND substr(id::text,15,1)='4' AND substr(id::text,20,1) IN ('8','9','a','b') AND length(record_id) > 0
  )`;
  yield* sql`GRANT SELECT, INSERT (id, record_id, snapshot, body) ON ea_collaboration.record_comments TO ea_collaborator`;
  yield* sql`CREATE OR REPLACE VIEW ea_collaboration.comments WITH (security_invoker = true) AS
    SELECT id, record_id, created_at, author_id, body,
      jsonb_build_object('id',id,'record',snapshot,'body',body,'author',author,
        'created_at',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS item
    FROM ea_collaboration.record_comments`;
  yield* sql`GRANT SELECT ON ea_collaboration.comments TO ea_collaborator`;
  yield* sql`CREATE OR REPLACE FUNCTION public.ea_comment_counts(ids text[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
      SELECT coalesce(jsonb_object_agg(record_id,n),'{}') FROM (
        SELECT record_id, count(c.id) AS n FROM (SELECT DISTINCT unnest(ids) AS record_id) keys
        LEFT JOIN ea_collaboration.comments c USING (record_id) GROUP BY record_id
      ) counts HAVING ea_collaboration.require_viewer('ea_collaboration.record_comments')
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION public.ea_list_comments(query jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
      SELECT coalesce(jsonb_agg(item || jsonb_build_object('cursor', jsonb_build_object(
        'id',id,'createdAt',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))
        ORDER BY created_at DESC,id DESC),'[]') FROM (
        SELECT * FROM ea_collaboration.comments WHERE record_id = query->>'recordId'
          AND (query->>'cursor' IS NULL OR (created_at,id) <
            ((query#>>'{cursor,createdAt}')::timestamptz,(query#>>'{cursor,id}')::uuid))
        ORDER BY created_at DESC,id DESC LIMIT ${sql.literal(String(commentPage.fetchLimit))}
      ) page HAVING ea_collaboration.require_viewer('ea_collaboration.record_comments')
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION public.ea_add_comment(draft jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
    BEGIN
      PERFORM ea_collaboration.require_viewer('ea_collaboration.record_comments');
      INSERT INTO ea_collaboration.record_comments(id,record_id,snapshot,body)
        VALUES ((draft->>'id')::uuid,draft->>'recordId',draft->'record',draft->>'body')
        ON CONFLICT (id) DO NOTHING;
      RETURN (SELECT item FROM ea_collaboration.comments
        WHERE id=(draft->>'id')::uuid AND author_id=ea_collaboration.viewer_id()
          AND record_id=draft->>'recordId' AND body=draft->>'body');
    END $$`;
});

const installFilters = Effect.fn(function* (sql: SqlClient) {
  yield* sql`CREATE TABLE IF NOT EXISTS ea_collaboration.saved_filters (
    id uuid PRIMARY KEY,
    owner_id text NOT NULL DEFAULT ea_collaboration.viewer_id(),
    author jsonb DEFAULT ea_collaboration.author(),
    visibility text NOT NULL CHECK (visibility IN ('private', 'shared')),
    title text NOT NULL CHECK (ea_collaboration.nonblank(title) AND ea_collaboration.units(title) <= 160),
    body text NOT NULL DEFAULT '' CHECK (ea_collaboration.units(body) <= 10000),
    filters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(filters) = 'object'),
    pinned boolean NOT NULL DEFAULT false,
    last_write text NOT NULL DEFAULT 'create' CHECK (last_write IN ('create', 'edit', 'pin', 'delete')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS saved_filters_listing_idx
    ON ea_collaboration.saved_filters (pinned DESC, updated_at DESC, id DESC)`;
  yield* sql`ALTER TABLE ea_collaboration.saved_filters ENABLE ROW LEVEL SECURITY`;
  yield* sql`DROP POLICY IF EXISTS ea_read ON ea_collaboration.saved_filters`;
  yield* sql`DROP POLICY IF EXISTS ea_create ON ea_collaboration.saved_filters`;
  yield* sql`DROP POLICY IF EXISTS ea_change ON ea_collaboration.saved_filters`;
  // Only an owner can reconcile a lost delete against its erased marker.
  yield* sql`CREATE POLICY ea_read ON ea_collaboration.saved_filters FOR SELECT TO ea_collaborator USING (
    owner_id = ea_collaboration.viewer_id() OR
    (ea_collaboration.viewer_id() IS NOT NULL AND visibility='shared' AND last_write <> 'delete')
  )`;
  yield* sql`CREATE POLICY ea_create ON ea_collaboration.saved_filters FOR INSERT TO ea_collaborator WITH CHECK (
    owner_id = ea_collaboration.viewer_id() AND author = ea_collaboration.author()
    AND substr(id::text,15,1)='4' AND substr(id::text,20,1) IN ('8','9','a','b')
  )`;
  yield* sql`CREATE POLICY ea_change ON ea_collaboration.saved_filters FOR UPDATE TO ea_collaborator
    USING (owner_id = ea_collaboration.viewer_id() AND last_write <> 'delete')
    WITH CHECK (owner_id = ea_collaboration.viewer_id())`;
  yield* sql`CREATE OR REPLACE FUNCTION ea_collaboration.filter_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
    BEGIN
      CASE NEW.last_write
        WHEN 'delete' THEN
          NEW.title:='Deleted'; NEW.body:=''; NEW.filters:='{}'; NEW.author:=NULL;
          NEW.pinned:=false; NEW.visibility:='private';
        WHEN 'pin' THEN
          NEW.title:=OLD.title; NEW.body:=OLD.body; NEW.filters:=OLD.filters; NEW.visibility:=OLD.visibility;
          NEW.version:=OLD.version+1;
        WHEN 'edit' THEN
          NEW.pinned:=OLD.pinned;
          NEW.version:=OLD.version+1;
        ELSE RAISE invalid_parameter_value;
      END CASE;
      NEW.updated_at:=clock_timestamp();
      RETURN NEW;
    END $$`;
  yield* sql`CREATE OR REPLACE TRIGGER ea_filter_change BEFORE UPDATE ON ea_collaboration.saved_filters
    FOR EACH ROW WHEN (row_security_active('ea_collaboration.saved_filters'::regclass))
    EXECUTE FUNCTION ea_collaboration.filter_change()`;
  yield* sql`GRANT SELECT, INSERT (id,title,body,filters,visibility), UPDATE (title,body,filters,visibility,pinned,last_write)
    ON ea_collaboration.saved_filters TO ea_collaborator`;
  yield* sql`CREATE OR REPLACE VIEW ea_collaboration.filters WITH (security_invoker = true) AS
    SELECT *,owner_id = ea_collaboration.viewer_id() AS is_owner,
      jsonb_build_object('id',id,'title',title,'body',body,'filters',filters,'pinned',pinned,
        'version',version,'visibility',visibility,'author',author,'is_owner',owner_id=ea_collaboration.viewer_id(),
        'created_at',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updated_at',to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS item
    FROM ea_collaboration.saved_filters`;
  yield* sql`GRANT SELECT ON ea_collaboration.filters TO ea_collaborator`;
  yield* sql`CREATE OR REPLACE FUNCTION public.ea_list_filters(query jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
      SELECT coalesce(jsonb_agg(item || jsonb_build_object('cursor',jsonb_build_object(
          'pinned',pinned,'id',id,'updatedAt',to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))
          ORDER BY pinned DESC,updated_at DESC,id DESC),'[]') FROM (
        SELECT * FROM ea_collaboration.filters f WHERE last_write <> 'delete'
          AND (query->>'cursor' IS NULL OR (pinned,updated_at,id) <
            ((query#>>'{cursor,pinned}')::boolean,(query#>>'{cursor,updatedAt}')::timestamptz,(query#>>'{cursor,id}')::uuid))
          AND (query->'ids' IS NULL OR id IN (SELECT jsonb_array_elements_text(query->'ids')::uuid))
          AND NOT EXISTS (
            SELECT FROM regexp_split_to_table(query->>'q','[[:space:]]+') token
            WHERE strpos(lower(concat_ws(' ',title,body,author->>'name',author->>'email',
              (SELECT string_agg(value,' ') FROM jsonb_each_text(f.filters)))), lower(token)) = 0
          )
        ORDER BY pinned DESC,updated_at DESC,id DESC LIMIT ${sql.literal(String(filterPage.fetchLimit))}
      ) page HAVING ea_collaboration.require_viewer('ea_collaboration.saved_filters')
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION public.ea_write_filter(command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
    DECLARE
      target_id uuid := (command->>'id')::uuid;
      expected bigint := (command->>'version')::bigint;
      action text := command->>'_tag';
      stored ea_collaboration.filters%ROWTYPE;
    BEGIN
      PERFORM ea_collaboration.require_viewer('ea_collaboration.saved_filters');
      IF action='save' AND expected IS NULL THEN
        INSERT INTO ea_collaboration.saved_filters(id,title,body,filters,visibility)
          VALUES(target_id,command->>'title',command->>'body',command->'filters',command->>'visibility')
          ON CONFLICT (id) DO NOTHING;
      ELSIF action='save' THEN
        UPDATE ea_collaboration.saved_filters SET title=command->>'title',body=command->>'body',
          filters=command->'filters',visibility=command->>'visibility',last_write='edit'
          WHERE id=target_id AND version=expected;
      ELSIF action='pin' THEN
        UPDATE ea_collaboration.saved_filters SET pinned=(command->>'pinned')::boolean,last_write='pin'
          WHERE id=target_id AND version=expected;
      ELSIF action='delete' THEN
        UPDATE ea_collaboration.saved_filters SET last_write='delete' WHERE id=target_id AND version=expected;
      ELSE RAISE invalid_parameter_value;
      END IF;
      SELECT * INTO stored FROM ea_collaboration.filters WHERE id=target_id;
      IF NOT FOUND THEN RETURN '"missing"'; END IF;
      IF NOT stored.is_owner THEN RETURN '"denied"'; END IF;
      IF stored.last_write='delete' THEN
        IF action='delete' AND stored.version=expected THEN RETURN '"deleted"'; END IF;
        RETURN '"missing"';
      END IF;
      IF stored.version=coalesce(expected,0)+1 THEN
        IF action='pin' AND stored.last_write='pin' AND stored.pinned=(command->>'pinned')::boolean
          THEN RETURN stored.item; END IF;
        IF action='save' AND stored.last_write=(CASE WHEN expected IS NULL THEN 'create' ELSE 'edit' END)
          AND stored.title=command->>'title' AND stored.body=command->>'body'
          AND stored.visibility=command->>'visibility' AND stored.filters=command->'filters'
          THEN RETURN stored.item; END IF;
      END IF;
      RETURN '"conflict"';
    END $$`;
});

/**
 * Provision one application's collaboration store per dedicated database.
 * The stable application key owns the private ea_collaboration schema and
 * the public RPCs. Repeating setup with another key fails before changing
 * policies. Run as the owner, never from a viewer request.
 */
export const installCollaboration = <E = never, R = never>(
  sql: SqlClient,
  {
    application,
    policies,
  }: {
    readonly application: string;
    readonly policies?: (sql: SqlClient) => Effect.Effect<void, E, R>;
  },
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* claimDatabase(sql, application);
      yield* installViewers(sql);
      yield* installComments(sql);
      yield* installFilters(sql);
      if (policies) yield* policies(sql);
      const functions = sql`public.ea_comment_counts(text[]), public.ea_list_comments(jsonb),
      public.ea_add_comment(jsonb), public.ea_list_filters(jsonb), public.ea_write_filter(jsonb)`;
      yield* sql`GRANT EXECUTE ON FUNCTION ea_collaboration.viewer_id(), ea_collaboration.author(),
      ea_collaboration.units(text), ea_collaboration.nonblank(text), ea_collaboration.require_viewer(regclass)
      TO ea_collaborator`;
      yield* sql`REVOKE EXECUTE ON FUNCTION ${functions} FROM PUBLIC`;
      yield* sql`GRANT EXECUTE ON FUNCTION ${functions} TO ea_collaborator`;
      yield* sql`NOTIFY pgrst, 'reload schema'`;
    }),
  );
