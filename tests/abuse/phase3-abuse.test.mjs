import assert from "node:assert/strict";
import test from "node:test";
import {
  DROP_CONFIG,
  getIstWeekKey,
  isCandidateEligible,
  scoreDropCandidate,
} from "../../supabase/functions/_shared/drop-scoring.ts";
import { moderateShortUserText } from "../../supabase/functions/_shared/text-moderation.ts";

function makeCandidate(overrides = {}) {
  return {
    userId: "user-default",
    collegeId: "college-mit",
    city: "Pune",
    graduationYear: 2026,
    branch: "CSE",
    gender: "woman",
    showMe: "men",
    universityScope: "all_universities",
    cityScope: "same_city",
    intents: ["relationship", "campus_friends"],
    languages: ["en", "hi"],
    interestIds: ["coffee_chats", "indie_music"],
    interestCategories: ["food", "music"],
    lastActiveIso: "2026-11-28T12:00:00Z",
    weeklyExposureCount: 0,
    ...overrides,
  };
}

test("Phase 3 Scoring Config & IST Week Key", () => {
  const sumWeights = Object.values(DROP_CONFIG.weights).reduce((a, b) => a + b, 0);
  assert.equal(Number(sumWeights.toFixed(4)), 1);
  assert.equal(DROP_CONFIG.defaultDropSize, 5);
  assert.equal(DROP_CONFIG.defaultWeeklyExposureCap, 25);

  // Sunday 18:29 UTC === Sunday 23:59 IST; Sunday 18:31 UTC === Monday 00:01 IST (next ISO week)
  const sunNightUtc = new Date("2026-11-29T18:29:00Z");
  const monEarlyIstUtc = new Date("2026-11-29T18:31:00Z");
  assert.notEqual(getIstWeekKey(sunNightUtc), getIstWeekKey(monEarlyIstUtc));
});

test("Phase 3 Eligibility: multi-university, bidirectional scopes, exposure cap, blocks & stealth", () => {
  const viewer = makeCandidate({
    userId: "viewer-mit",
    collegeId: "college-mit",
    gender: "man",
    showMe: "women",
    universityScope: "all_universities",
    cityScope: "same_city",
  });

  const partnerCandidate = makeCandidate({
    userId: "cand-partner",
    collegeId: "college-partner",
    city: "Pune",
    gender: "woman",
    showMe: "men",
    universityScope: "all_universities",
    cityScope: "same_city",
  });

  // 1. Multi-university allowed when both allow all_universities in same city
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: partnerCandidate,
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    true
  );

  // 2. my_university_only honored in BOTH directions (even if viewer is all_universities)
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: { ...partnerCandidate, universityScope: "my_university_only" },
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );

  // 3. same_city blocks different city even under all_universities
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: { ...partnerCandidate, city: "Mumbai" },
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );

  // 4. Zero intent overlap excluded
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: { ...partnerCandidate, intents: ["study_buddy"] },
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );

  // 5. Bidirectional Show Me mismatch excluded
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: { ...partnerCandidate, showMe: "women" },
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );

  // 6. Exposure cap, duplicate/seen, blocks, and stealth hooks enforced
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: { ...partnerCandidate, weeklyExposureCount: 25 },
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: partnerCandidate,
      isBlockedBidirectional: true,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: partnerCandidate,
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: true,
      weeklyExposureCap: 25,
    }),
    false
  );
  assert.equal(
    isCandidateEligible({
      viewer,
      candidate: { ...partnerCandidate, branch: "Mechanical" },
      candidateStealth: {
        isEnabled: true,
        hiddenUserIds: [],
        hiddenCollegeIds: [],
        hiddenGradYears: [],
        hiddenBranches: ["cse"],
      },
      isBlockedBidirectional: false,
      alreadyShownOrMatchedOrLiked: false,
      weeklyExposureCap: 25,
    }),
    false
  );
});

test("Phase 3 Scoring: IDF rare interest weighting + under-exposed fairness boost", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  const freq = new Map([
    ["philosophy", 2],
    ["coffee_chats", 80],
    ["indie_music", 15],
  ]);

  const viewer = makeCandidate({
    userId: "v",
    interestIds: ["philosophy", "coffee_chats"],
    interestCategories: ["books", "food"],
  });

  const rareMatch = makeCandidate({
    userId: "rare",
    interestIds: ["philosophy"],
    interestCategories: ["books"],
    weeklyExposureCount: 0,
  });
  const commonMatch = makeCandidate({
    userId: "common",
    interestIds: ["coffee_chats"],
    interestCategories: ["food"],
    weeklyExposureCount: 0,
  });

  const rareScore = scoreDropCandidate({
    viewer,
    candidate: rareMatch,
    interestFrequencies: freq,
    totalActiveUsers: 100,
    weeklyExposureCap: 25,
    now,
  });
  const commonScore = scoreDropCandidate({
    viewer,
    candidate: commonMatch,
    interestFrequencies: freq,
    totalActiveUsers: 100,
    weeklyExposureCap: 25,
    now,
  });
  assert.ok(rareScore.score > commonScore.score);

  const highExposureScore = scoreDropCandidate({
    viewer,
    candidate: { ...commonMatch, weeklyExposureCount: 24 },
    interestFrequencies: freq,
    totalActiveUsers: 100,
    weeklyExposureCap: 25,
    now,
  });
  assert.ok(commonScore.score > highExposureScore.score);
});

test("Phase 3 Moderation: allows clean notes and blocks links, payment scams, abuse, and >300 chars", () => {
  assert.equal(moderateShortUserText(null).ok, true);
  assert.equal(moderateShortUserText("Great prompt answer on campus chai!").ok, true);

  assert.equal(moderateShortUserText("Check my insta at https://instagram.com/test").reasonCode, "LINKS_NOT_ALLOWED");
  assert.equal(moderateShortUserText("Message me on bit.ly/abc123").reasonCode, "LINKS_NOT_ALLOWED");
  assert.equal(moderateShortUserText("Send ₹500 on UPI for coffee").reasonCode, "COMMENT_MODERATION_REJECTED");
  assert.equal(moderateShortUserText("blackmail threat").reasonCode, "COMMENT_MODERATION_REJECTED");
  assert.equal(moderateShortUserText("x".repeat(301)).reasonCode, "COMMENT_TOO_LONG");
});
