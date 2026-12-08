-- ==============================================================================
-- Migration: 20261208120000_whatsapp_share_audit_log.sql
-- Purpose:
--   Add metadata-only audit log table `public.whatsapp_share_logs` to track
--   free WhatsApp PDF shares (who, agency_id, document_type, document_number,
--   time, method used, attachment filenames, and whether AES-256 password
--   protection was enabled).
--   Never stores PDF contents, storage links, or passwords.
--   Additive & backward-compatible only: no drops, no renames, no RLS lockouts.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.whatsapp_share_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id UUID NOT NULL REFERENCES public.agencies(id) ON DELETE CASCADE,
  shared_by UUID NOT NULL,
  document_type TEXT NOT NULL,
  document_number TEXT,
  recipient_phone TEXT,
  attachment_names TEXT[] NOT NULL DEFAULT '{}'::text[],
  password_protected BOOLEAN NOT NULL DEFAULT false,
  share_method TEXT NOT NULL CHECK (share_method IN ('mobile-share', 'desktop-download')),
  shared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_share_logs_agency_id
  ON public.whatsapp_share_logs (agency_id);

CREATE INDEX IF NOT EXISTS idx_whatsapp_share_logs_shared_at
  ON public.whatsapp_share_logs (shared_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_share_logs_doc_type
  ON public.whatsapp_share_logs (agency_id, document_type);

ALTER TABLE public.whatsapp_share_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.whatsapp_share_logs FROM PUBLIC, anon;
GRANT SELECT, INSERT ON TABLE public.whatsapp_share_logs TO authenticated;

DROP POLICY IF EXISTS whatsapp_share_logs_strict_select ON public.whatsapp_share_logs;
CREATE POLICY whatsapp_share_logs_strict_select
  ON public.whatsapp_share_logs
  FOR SELECT TO authenticated
  USING (
    agency_id = (SELECT public.current_user_agency_id())
    OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role))
  );

DROP POLICY IF EXISTS whatsapp_share_logs_strict_insert ON public.whatsapp_share_logs;
CREATE POLICY whatsapp_share_logs_strict_insert
  ON public.whatsapp_share_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      agency_id = (SELECT public.current_user_agency_id())
      AND shared_by = (SELECT auth.uid())
    )
    OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role))
  );

NOTIFY pgrst, 'reload schema';

