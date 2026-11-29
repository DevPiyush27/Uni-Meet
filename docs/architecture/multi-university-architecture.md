# Multi-University Architecture Decision (Phase 1 -> Phase 2+)

> **Date:** 2026-11-29
> **Status:** Founder-confirmed product architecture

## Core Principles

1. **Multi-university by default:** Uni-Meet is not locked to a single campus silo. Verified students from one approved university can discover, view profiles of, and connect with verified students from other active universities.
2. **Strict campus identity verification:** Every user must still verify an official student email against an active row in `public.colleges` (starting with **MIT-ADT University, Pune** as our first launch campus once its official email domain(s) are confirmed).
3. **No `same college_id` RLS or matching silo:**
   - **Phase 1 RLS audit:**
     - `public.colleges` (`colleges_select_active`) allows `anon` and `authenticated` to read all active universities (`is_active = true`).
     - `public.accounts` (`accounts_select_own`), `public.user_consents`, and `public.verification_attempts` remain strictly owner-only (`auth.uid() = id/user_id`) because they store private verification metadata (`email_hash`, `email_domain`, scores).
     - `public.accounts_private`, `public.underage_blocks`, `public.otp_challenges`, `public.rate_limits`, and `public.disposable_email_domains` remain server-only.
     - Therefore, **no Phase 1 RLS policy restricts discovery or matching to a single `college_id`**, and no Phase 1 SQL edits are required.
   - **Phase 2 & 3 design:**
     - Create a dedicated `public.profiles` table (plus server-side discovery functions) exposing display-safe fields and each student's verified university name/badge from `public.colleges` without exposing private `accounts` columns.
     - Do **not** restrict `profiles` visibility, likes, matches, or Weekly Drop RLS/queries to `same college_id`.
     - Discovery preferences default to **`All Universities`** (`all_universities`), with an option to filter by **`My University Only`** (`my_university_only`) alongside city/coarse distance filters (never storing exact GPS coordinates).
