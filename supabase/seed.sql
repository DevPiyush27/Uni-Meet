-- Non-PII reference seed for local development & curated Phase 2 options.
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
    'mit-adt-pune',
    'MIT-ADT University',
    'IN',
    'Pune',
    array['mituniversity.edu.in'],
    500,
    true
  ),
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
    'example-partner-campus',
    'Example Partner Campus (Multi-University Test Fixture)',
    'IN',
    'Pune',
    array['partner-dev.edu.in'],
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

insert into public.disposable_email_domains (domain) values
  ('mailinator.com'),
  ('guerrillamail.com'),
  ('10minutemail.com'),
  ('temp-mail.org'),
  ('yopmail.com'),
  ('trashmail.com'),
  ('throwawaymail.com'),
  ('getnada.com'),
  ('tempmail.com'),
  ('dispostable.com'),
  ('fakeinbox.com'),
  ('sharklasers.com')
on conflict (domain) do nothing;

insert into public.languages (code, label, is_active, sort_order) values
  ('en', 'English', true, 1),
  ('hi', 'Hindi', true, 2),
  ('mr', 'Marathi', true, 3),
  ('ta', 'Tamil', true, 4),
  ('te', 'Telugu', true, 5),
  ('kn', 'Kannada', true, 6),
  ('bn', 'Bengali', true, 7),
  ('gu', 'Gujarati', true, 8),
  ('ml', 'Malayalam', true, 9),
  ('pa', 'Punjabi', true, 10)
on conflict (code) do nothing;

insert into public.interests (id, label, category, is_active, sort_order) values
  ('coffee_walks', 'Coffee Walks', 'Lifestyle', true, 1),
  ('indie_music', 'Indie Music', 'Music', true, 2),
  ('film_photography', 'Film & Photography', 'Creative', true, 3),
  ('cricket', 'Cricket', 'Sports', true, 4),
  ('badminton', 'Badminton', 'Sports', true, 5),
  ('gym_fitness', 'Gym & Fitness', 'Sports', true, 6),
  ('hiking_treks', 'Sahyadri Treks', 'Outdoors', true, 7),
  ('hackathons', 'Hackathons & Tech', 'Campus', true, 8),
  ('design_art', 'Design & Sketching', 'Creative', true, 9),
  ('books_sci_fi', 'Books & Reading', 'Culture', true, 10),
  ('street_food', 'Street Food Hunts', 'Food', true, 11),
  ('cooking', 'Cooking', 'Food', true, 12),
  ('standup_comedy', 'Stand-up Comedy', 'Culture', true, 13),
  ('board_games', 'Board Games & Chess', 'Games', true, 14),
  ('running_club', 'Morning Runs', 'Sports', true, 15),
  ('startups', 'Startups & Product', 'Campus', true, 16)
on conflict (id) do nothing;

insert into public.prompts (id, question, is_active, sort_order) values
  ('sunday_afternoon', 'My ideal Sunday afternoon on or off campus looks like...', true, 1),
  ('study_spot', 'My go-to spot to focus or grab chai near campus is...', true, 2),
  ('green_flag', 'A small green flag I always appreciate is...', true, 3),
  ('playlist_vibe', 'The song or artist I never skip right now is...', true, 4),
  ('weekend_plan', 'Ask me about the time I tried...', true, 5),
  ('together_goal', 'I am hoping to meet someone on Uni-Meet to...', true, 6)
on conflict (id) do nothing;
