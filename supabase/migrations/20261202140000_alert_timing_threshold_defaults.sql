-- Additive, idempotent migration: Preset default alert timing & threshold settings
-- Days Before Departure to Alert: 2 days
-- Days Before Due Date to Alert: 1 day

CREATE TABLE IF NOT EXISTS public.reminder_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id UUID NOT NULL UNIQUE,
  opening_time TIME DEFAULT '09:00:00',
  closing_time TIME DEFAULT '20:00:00',
  flight_alerts_enabled BOOLEAN DEFAULT true,
  umrah_alerts_enabled BOOLEAN DEFAULT true,
  daily_expense_reminder_enabled BOOLEAN DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

ALTER TABLE public.reminder_settings
  ADD COLUMN IF NOT EXISTS days_before_departure INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS days_before_due_date INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS alert_preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.reminder_settings
  ALTER COLUMN days_before_departure SET DEFAULT 2,
  ALTER COLUMN days_before_due_date SET DEFAULT 1,
  ALTER COLUMN alert_preferences SET DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reminder_settings_days_before_departure_check'
      AND conrelid = 'public.reminder_settings'::regclass
  ) THEN
    ALTER TABLE public.reminder_settings
      ADD CONSTRAINT reminder_settings_days_before_departure_check
      CHECK (days_before_departure >= 1 AND days_before_departure <= 30);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reminder_settings_days_before_due_date_check'
      AND conrelid = 'public.reminder_settings'::regclass
  ) THEN
    ALTER TABLE public.reminder_settings
      ADD CONSTRAINT reminder_settings_days_before_due_date_check
      CHECK (days_before_due_date >= 1 AND days_before_due_date <= 14);
  END IF;
END $$;

INSERT INTO public.reminder_settings (agency_id, days_before_departure, days_before_due_date, alert_preferences)
SELECT
  a.id,
  2,
  1,
  jsonb_build_object('daysBeforeDeparture', 2, 'daysBeforeDueDate', 1)
FROM public.agencies a
ON CONFLICT (agency_id) DO UPDATE
SET
  days_before_departure = 2,
  days_before_due_date = 1,
  alert_preferences = COALESCE(public.reminder_settings.alert_preferences, '{}'::jsonb)
    || jsonb_build_object('daysBeforeDeparture', 2, 'daysBeforeDueDate', 1),
  updated_at = now();

NOTIFY pgrst, 'reload schema';

