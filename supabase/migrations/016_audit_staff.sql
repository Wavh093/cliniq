-- ============================================================
-- OH Dental Studio — Migration 016: Audit trail on staff changes
-- ============================================================
-- Staff invites/role changes/removals were the one sensitive table with
-- no immutable change history (write_audit_log() was only attached to
-- patients, appointments, and inventory_items in 002_functions_triggers.sql).
-- Given staff rows control access level (role) and account status (active),
-- changes here should be auditable the same way. write_audit_log() already
-- reads NEW/OLD.practice_id and NEW/OLD.id generically, so no function
-- changes are needed — just attach the existing trigger.

CREATE TRIGGER audit_staff
  AFTER INSERT OR UPDATE OR DELETE ON staff
  FOR EACH ROW EXECUTE FUNCTION write_audit_log();
