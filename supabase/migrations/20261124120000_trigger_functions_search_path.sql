-- Account deletion failed with a 500 for any account that had list items.
-- The auth service deletes the user with search_path = auth, so trigger
-- functions that name tables without a schema (update_item_count_on_delete
-- reads "lists") could not find them when the delete cascaded into items.
-- Pin the search path on every public trigger function that lacks one.

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prorettype = 'trigger'::regtype
      AND NOT EXISTS (
        SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%'
      )
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, extensions', fn.signature);
  END LOOP;
END $$;
