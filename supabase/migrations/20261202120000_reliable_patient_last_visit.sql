-- "Last Visit" used to be MAX(appointments.date), so a future Scheduled
-- appointment showed as if the patient had already been seen. The value now
-- means the last date the patient was actually treated:
--
--   * appointments marked Completed on or before today, and
--   * treatment rows in the chart, which prove attendance even when staff never
--     switched the appointment status.
--
-- Scheduled and Cancelled appointments are intentions, not visits. Future dates
-- are ignored in both sources, and medicine sales are excluded because they do
-- not record a visit (only 2 patients have sales, none newer than their visit).
--
-- Production measurements behind this rule (2026-12-02): 1592 of the 3172
-- patients with appointments were showing a future "last visit"; 380 patients
-- had a charted treatment newer than their last Completed appointment and 46
-- had treatments but no Completed appointment at all; only 6 of the 1033
-- unmarked past Scheduled appointments had any treatment on that day.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- Bounded, index-backed lookup for callers that only need the date (the
-- appointment tab). Existing partial indexes already serve it, verified with
-- EXPLAIN: idx_appointments_auto_opt_visit (patient_id, date) WHERE
-- status = 'Completed' and idx_treatments_auto_opt_visit (patient_id, date)
-- are used as backward index-only scans with LIMIT 1 per patient.
CREATE OR REPLACE FUNCTION public.patient_last_visits(
  p_location_id UUID,
  p_patient_ids UUID[]
)
RETURNS TABLE (
  patient_id UUID,
  last_visit DATE
)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH requested AS (
    SELECT DISTINCT unnest(p_patient_ids) AS id
  ),
  allowed AS (
    SELECT patient.id
    FROM public.patients AS patient
    JOIN requested ON requested.id = patient.id
  )
  SELECT
    allowed.id AS patient_id,
    GREATEST(completed.last_visit, treated.last_visit) AS last_visit
  FROM allowed
  LEFT JOIN LATERAL (
    SELECT MAX(appointment.date) AS last_visit
    FROM public.appointments AS appointment
    WHERE appointment.patient_id = allowed.id
      AND appointment.status = 'Completed'
      AND appointment.date <= CURRENT_DATE
      AND (p_location_id IS NULL OR appointment.location_id = p_location_id)
  ) AS completed ON TRUE
  LEFT JOIN LATERAL (
    SELECT MAX(treatment.date) AS last_visit
    FROM public.treatments AS treatment
    WHERE treatment.patient_id = allowed.id
      AND treatment.date <= CURRENT_DATE
      AND (p_location_id IS NULL OR treatment.location_id = p_location_id)
  ) AS treated ON TRUE;
$$;

REVOKE ALL ON FUNCTION public.patient_last_visits(UUID, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.patient_last_visits(UUID, UUID[]) TO anon, authenticated;

-- The directory summaries keep their existing contract; only last_visit changes
-- so the patient tab and the appointment tab can never disagree.
CREATE OR REPLACE FUNCTION public.patient_directory_summaries(
  p_location_id UUID,
  p_patient_ids UUID[]
)
RETURNS TABLE (
  patient_id UUID,
  last_visit DATE,
  next_appointment JSONB,
  treatments JSONB,
  doctor_names TEXT[]
)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH requested AS (
    SELECT DISTINCT unnest(p_patient_ids) AS id
  ),
  allowed AS (
    SELECT patient.id
    FROM public.patients AS patient
    JOIN requested ON requested.id = patient.id
  )
  SELECT
    allowed.id AS patient_id,
    GREATEST(
      (
        SELECT MAX(appointment.date)
        FROM public.appointments AS appointment
        WHERE appointment.patient_id = allowed.id
          AND appointment.status = 'Completed'
          AND appointment.date <= CURRENT_DATE
          AND (p_location_id IS NULL OR appointment.location_id = p_location_id)
      ),
      (
        SELECT MAX(treatment.date)
        FROM public.treatments AS treatment
        WHERE treatment.patient_id = allowed.id
          AND treatment.date <= CURRENT_DATE
          AND (p_location_id IS NULL OR treatment.location_id = p_location_id)
      )
    ) AS last_visit,
    (
      SELECT jsonb_build_object(
        'id', appointment.id,
        'date', appointment.date,
        'time', appointment.time,
        'status', appointment.status
      )
      FROM public.appointments AS appointment
      WHERE appointment.patient_id = allowed.id
        AND (p_location_id IS NULL OR appointment.location_id = p_location_id)
        AND appointment.status = 'Scheduled'
        AND (appointment.date > CURRENT_DATE
          OR (appointment.date = CURRENT_DATE AND appointment.time >= LOCALTIME))
      ORDER BY appointment.date, appointment.time, appointment.id
      LIMIT 1
    ) AS next_appointment,
    COALESCE((
      SELECT jsonb_agg(to_jsonb(preview) ORDER BY preview.date DESC NULLS LAST, preview.id DESC)
      FROM (
        SELECT treatment.id,
               treatment.date,
               treatment.description,
               treatment.doctor_id,
               doctor.name AS doctor_name
        FROM public.treatments AS treatment
        LEFT JOIN public.doctors AS doctor ON doctor.id = treatment.doctor_id
        WHERE treatment.patient_id = allowed.id
          AND (p_location_id IS NULL OR treatment.location_id = p_location_id)
        ORDER BY treatment.date DESC NULLS LAST, treatment.id DESC
        LIMIT 4
      ) AS preview
    ), '[]'::jsonb) AS treatments,
    COALESCE((
      SELECT array_agg(DISTINCT doctor.name ORDER BY doctor.name)
      FROM public.treatments AS treatment
      JOIN public.doctors AS doctor ON doctor.id = treatment.doctor_id
      WHERE treatment.patient_id = allowed.id
        AND (p_location_id IS NULL OR treatment.location_id = p_location_id)
        AND NULLIF(BTRIM(doctor.name), '') IS NOT NULL
    ), ARRAY[]::TEXT[]) AS doctor_names
  FROM allowed;
$$;

REVOKE ALL ON FUNCTION public.patient_directory_summaries(UUID, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.patient_directory_summaries(UUID, UUID[]) TO anon, authenticated;

ANALYZE public.appointments;
ANALYZE public.treatments;

COMMIT;
