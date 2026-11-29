# Multi-University Architecture Decision (Phase 1 -> Phase 3+)

> **Date:** 2026-11-29
> **Status:** Founder-confirmed product architecture

## Core Principles

1. **Multi-university by default:** Uni-Meet is not locked to a single campus silo. Verified students from one approved university can discover, view profiles of, and connect with verified students from other active universities.
2. **Strict campus identity verification:** Every user must still verify an official student email against an active row in `public.colleges`. First launch campus: **MIT-ADT University, Pune** (`mituniversity.edu.in`; configurable in `public.colleges` if additional domains are needed).
3. **No `same college_id` RLS or matching silo:**
   - **Phase 1 RLS:** `public.colleges` exposes all active universities; `public.accounts` stays strictly owner-only.
   - **Phase 2 (`profiles` & media):**
     - `public.profiles` exposes display-safe fields and each student's verified university badge (`college_id` -> `colleges.display_name`, `city`) across **all active universities** to verified users, with zero `same college_id` RLS restriction.
     - Sensitive matching preferences (`show_me`, `university_scope`, `city_scope`) live in a separate owner-only `public.discovery_preferences` table so strangers cannot scrape another student's preferences.
     - Discovery preferences default to **`All Universities`** (`all_universities`) vs. **`My University Only`** (`my_university_only`), alongside coarse city scope.
   - **Phase 3 (Weekly Drop & Secret Crush `F-15`):**
     - Both Weekly Drop and **Secret Crush (`F-15`)** are multi-university by default (honoring each user's `university_scope` preference, bidirectional blocks, and stealth rules once enabled).
