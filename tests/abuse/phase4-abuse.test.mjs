import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateAutomatedSafetyOutcome,
  getReportPriority,
  REPORT_CATEGORIES,
} from "../../supabase/functions/_shared/safety-policy.ts";
import { moderateChatMessage } from "../../supabase/functions/_shared/text-moderation.ts";

test("Phase 4 Chat Moderation: accepts normal messages and blocks empty, >2000, links, scams, and severe safety abuse", () => {
  assert.equal(moderateChatMessage("Hey! Want to grab coffee at the campus canteen?").ok, true);

  assert.equal(moderateChatMessage("   ").reasonCode, "EMPTY_MESSAGE");
  assert.equal(moderateChatMessage("a".repeat(2001)).reasonCode, "MESSAGE_TOO_LONG");

  const linkRes = moderateChatMessage("Add me on https://phish.example.com/login");
  assert.equal(linkRes.ok, false);
  assert.equal(linkRes.reasonCode, "LINKS_NOT_ALLOWED");

  const scamRes = moderateChatMessage("Send 500 via GPay or share OTP");
  assert.equal(scamRes.ok, false);
  assert.equal(scamRes.reasonCode, "SCAM_PATTERN_REJECTED");
  assert.equal(scamRes.severeSafetyFlag, true);

  for (const dangerous of [
    "I will blackmail you with nude leak photos",
    "I am 16 years old actually",
    "kill yourself now",
  ]) {
    const res = moderateChatMessage(dangerous);
    assert.equal(res.ok, false);
    assert.equal(res.reasonCode, "SAFETY_POLICY_VIOLATION");
    assert.equal(res.severeSafetyFlag, true);
  }
});

test("Phase 4 Safety Policy: priority queue ordering, griefing protection, corroborated auto-ban, and strike ladder", () => {
  assert.equal(REPORT_CATEGORIES.includes("ncii"), true);
  assert.equal(getReportPriority("underage"), 1);
  assert.equal(getReportPriority("safety_threat"), 1);
  assert.equal(getReportPriority("ncii"), 1);
  assert.equal(getReportPriority("harassment"), 2);
  assert.equal(getReportPriority("scam"), 2);
  assert.equal(getReportPriority("fake_profile"), 3);

  // 1. Single uncorroborated critical report escalates P1 urgently without 1-click grief ban
  const singleCritical = evaluateAutomatedSafetyOutcome({
    category: "safety_threat",
    evidenceFlagged: false,
    distinctReportersCount: 1,
    activeStrikesCount: 0,
  });
  assert.equal(singleCritical.priority, 1);
  assert.equal(singleCritical.autoEscalate, true);
  assert.equal(singleCritical.preserveEvidence, true);
  assert.equal(singleCritical.suspendAccount, false);
  assert.equal(singleCritical.strikeAction, "none");

  // 2. Corroborated critical category (evidence or 2+ distinct reporters) triggers instant permanent ban
  const evidencedNcii = evaluateAutomatedSafetyOutcome({
    category: "ncii",
    evidenceFlagged: true,
    distinctReportersCount: 1,
    activeStrikesCount: 0,
  });
  assert.equal(evidencedNcii.strikeAction, "permanent_ban");
  assert.equal(evidencedNcii.suspendAccount, true);
  assert.equal(evidencedNcii.priority, 1);

  const corroboratedUnderage = evaluateAutomatedSafetyOutcome({
    category: "underage",
    evidenceFlagged: false,
    distinctReportersCount: 2,
    activeStrikesCount: 0,
  });
  assert.equal(corroboratedUnderage.strikeAction, "permanent_ban");
  assert.equal(corroboratedUnderage.suspendAccount, true);

  // 3. Strike ladder for repeat reports on harassment / scam
  const twoHarassment = evaluateAutomatedSafetyOutcome({
    category: "harassment",
    evidenceFlagged: false,
    distinctReportersCount: 2,
    activeStrikesCount: 0,
  });
  assert.equal(twoHarassment.strikeAction, "warning");
  assert.equal(twoHarassment.suspendAccount, false);

  const threeFake = evaluateAutomatedSafetyOutcome({
    category: "fake_profile",
    evidenceFlagged: false,
    distinctReportersCount: 3,
    activeStrikesCount: 0,
  });
  assert.equal(threeFake.strikeAction, "temp_suspension");
  assert.equal(threeFake.suspendAccount, true);

  const evidencedScam = evaluateAutomatedSafetyOutcome({
    category: "scam",
    evidenceFlagged: true,
    distinctReportersCount: 1,
    activeStrikesCount: 0,
  });
  assert.equal(evidencedScam.strikeAction, "temp_suspension");
  assert.equal(evidencedScam.suspendAccount, true);
});
