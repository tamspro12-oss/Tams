-- Additive, backward-compatible migration (Change 1):
-- Records per-user timestamp when the first-time notification permission soft-ask was shown.
-- Existing users and rows remain untouched (NULL).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS notification_prompt_shown_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN public.profiles.notification_prompt_shown_at IS
  'Timestamp when the user saw or dismissed the first-time notification permission soft-ask prompt.';

