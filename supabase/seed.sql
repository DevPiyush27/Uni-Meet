-- Non-PII reference seed for local development only.
-- VERIFY-LEGAL: Confirm grievance_contact and retention figures with counsel before beta.

insert into public.legal_regions (
  code,
  display_name,
  minimum_age_years,
  primary_data_region,
  consent_text_version,
  supported_locales,
  grievance_contact,
  is_active
) values (
  'IN',
  'India',
  18,
  'ap-south-1',
  'v0.1-draft',
  array['en'],
  jsonb_build_object(
    'status', 'VERIFY-LEGAL',
    'entityName', 'Pending Founder Input',
    'officerName', 'Pending Founder Input',
    'email', 'grievance-placeholder@example.invalid'
  ),
  true
)
on conflict (code) do nothing;

insert into public.colleges (
  slug,
  display_name,
  country_code,
  city,
  allowed_email_domains,
  waitlist_threshold,
  is_active
) values
  (
    'example-dev-campus',
    'Example Dev Campus (Active Test Fixture)',
    'IN',
    'Pune',
    array['example-dev.edu.in'],
    500,
    true
  ),
  (
    'example-inactive-campus',
    'Example Inactive Campus (Hidden From Clients)',
    'IN',
    'Mumbai',
    array['inactive-dev.edu.in'],
    500,
    false
  )
on conflict (slug) do nothing;
