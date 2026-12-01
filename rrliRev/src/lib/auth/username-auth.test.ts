import assert from "node:assert/strict";
import test from "node:test";

import { hashWithArgon2id, verifyWithArgon2id } from "./argon2id.ts";
import {
  evaluatePasswordCriteria,
  generateRandomTemporaryPassword,
  PREDEFINED_SECURITY_QUESTIONS,
  validateUsernameFormat,
} from "./password-policy.ts";
import {
  authorizeServerAccountReset,
  completeInitialServerAccountSetup,
  createServerAccountProfile,
  findServerAccountById,
  findServerAccountByUsername,
  getServerAccountRecoveryState,
  resetServerAccountPasswordWithToken,
  updateServerAccountContact,
  updateServerAccountPassword,
  updateServerAccountUsername,
  verifyServerAccountCredentials,
  verifyServerAccountCurrentPassword,
  verifyServerAccountSecurityAnswer,
} from "./server-account-store.ts";

test("RFC 9106 Argon2id password and answer hashing", async () => {
  const secret = "SafePassword2026!";
  const hash = hashWithArgon2id(secret);

  assert.ok(hash.startsWith("$argon2id$v=19$m="), "Hash must adhere to RFC 9106 Argon2id string format");

  const validMatch = verifyWithArgon2id(secret, hash);
  assert.equal(validMatch, true, "Valid secret must verify against Argon2id hash");

  const invalidMatch = verifyWithArgon2id("WrongPassword2026!", hash);
  assert.equal(invalidMatch, false, "Invalid secret must fail verification");

  const caseSensitiveMatch = verifyWithArgon2id("safepassword2026!", hash);
  assert.equal(caseSensitiveMatch, false, "Passwords are strictly case-sensitive");
});

test("RouteX password criteria validation", () => {
  // 1. Min 8 characters
  const short = evaluatePasswordCriteria("Abc1");
  assert.equal(short.isValid, false);
  assert.equal(short.checks.minLength, false);

  // 2. Requires at least one letter
  const noLetter = evaluatePasswordCriteria("1234567890");
  assert.equal(noLetter.isValid, false);
  assert.equal(noLetter.checks.hasLetter, false);

  // 3. Requires at least one number
  const noNumber = evaluatePasswordCriteria("OnlyLettersHere");
  assert.equal(noNumber.isValid, false);
  assert.equal(noNumber.checks.hasNumber, false);

  // 4. Whitespace only rejected
  const allWhitespace = evaluatePasswordCriteria("        ");
  assert.equal(allWhitespace.isValid, false);
  assert.equal(allWhitespace.checks.notWhitespaceOnly, false);

  // 5. Common passwords rejected
  const common = evaluatePasswordCriteria("password123");
  assert.equal(common.isValid, false);
  assert.equal(common.checks.notCommon, false);

  // 6. Valid password with only letters and numbers (no special char required)
  const validSimple = evaluatePasswordCriteria("simplePass1");
  assert.equal(validSimple.isValid, true);
  assert.equal(validSimple.checks.minLength, true);
  assert.equal(validSimple.checks.hasLetter, true);
  assert.equal(validSimple.checks.hasNumber, true);
  assert.equal(validSimple.checks.notCommon, true);
  assert.equal(validSimple.checks.notWhitespaceOnly, true);

  // 7. Valid password with special characters
  const validWithSpecial = evaluatePasswordCriteria("SecurePass2026!#$");
  assert.equal(validWithSpecial.isValid, true);
});

test("Random temporary password generation", () => {
  const pwd1 = generateRandomTemporaryPassword();
  const pwd2 = generateRandomTemporaryPassword();

  assert.equal(pwd1.length, 12, "Temporary password must be 12 characters long");
  assert.equal(pwd2.length, 12, "Temporary password must be 12 characters long");
  assert.notEqual(pwd1, pwd2, "Consecutive generated temporary passwords must be distinct");

  const validation = evaluatePasswordCriteria(pwd1);
  assert.equal(validation.isValid, true, "Generated temporary password must pass password policy");
  assert.equal(validation.checks.hasLetter, true);
  assert.equal(validation.checks.hasNumber, true);
  assert.equal(validation.checks.notCommon, true);
});

test("Existing seeded accounts are pre-configured without required first-login setup", () => {
  const seededUsernames = ["admin", "operations", "finance", "hr", "secretary", "customerrep"];
  for (const u of seededUsernames) {
    const account = findServerAccountByUsername(u);
    assert.ok(account, `Seeded account @${u} must exist`);
    assert.equal(
      account?.mustChangePassword,
      false,
      `Seeded account @${u} must not require password change`,
    );
    assert.equal(
      account?.hasSecurityQuestion,
      true,
      `Seeded account @${u} must already have security question configured`,
    );
  }
});

test("Username format and case-insensitive normalization", () => {
  assert.equal(validateUsernameFormat("admin").isValid, true);
  assert.equal(validateUsernameFormat("john.doe").isValid, true);
  assert.equal(validateUsernameFormat("ops-lead_01").isValid, true);

  // Invalid: too short (< 3 chars)
  assert.equal(validateUsernameFormat("ab").isValid, false);

  // Invalid: too long (> 30 chars)
  assert.equal(validateUsernameFormat("a".repeat(31)).isValid, false);

  // Invalid characters
  assert.equal(validateUsernameFormat("user@domain").isValid, false);
  assert.equal(validateUsernameFormat("user name").isValid, false);
  assert.equal(validateUsernameFormat("user$pass").isValid, false);

  // Must start with alphanumeric
  assert.equal(validateUsernameFormat(".invalid").isValid, false);
  assert.equal(validateUsernameFormat("-invalid").isValid, false);
});

test("Case-insensitive username authentication with case-sensitive passwords", async () => {
  // Match with exact username
  const exact = await verifyServerAccountCredentials("mori_mochi", "admin");
  assert.equal(exact.ok, true, "Exact username matches");
  if (exact.ok) {
    assert.equal(exact.profile.username, "mori_mochi");
  }

  // Match with uppercase username
  const upper = await verifyServerAccountCredentials("MORI_MOCHI", "admin");
  assert.equal(upper.ok, true, "Uppercase username matches case-insensitively");
  if (upper.ok && exact.ok) {
    assert.equal(upper.profile.id, exact.profile.id);
  }

  // Match with surrounding whitespace trimmed
  const trimmed = await verifyServerAccountCredentials("  mori_mochi  ", "admin");
  assert.equal(trimmed.ok, true, "Whitespace is trimmed on username");

  // Wrong password rejected
  const wrongPassword = await verifyServerAccountCredentials("admin", "Admin");
  assert.equal(wrongPassword.ok, false, "Password is strictly case-sensitive");

  // Non-existent username rejected
  const nonExistent = await verifyServerAccountCredentials("ghost_user", "admin");
  assert.equal(nonExistent.ok, false, "Non-existent user rejected");
});

test("Provisioning account with temporary password requires first-login setup", async () => {
  const provisionUsername = `temp_${Date.now()}`;
  const temporaryPassword = "TempPassword2026!";

  const created = createServerAccountProfile({
    username: provisionUsername,
    fullName: "Temporary Test Staff",
    role: "operations",
    temporaryPassword,
  });

  assert.equal(created.ok, true);
  if (!created.ok) return;

  assert.equal(created.profile.mustChangePassword, true, "Account must require password change upon creation");
  assert.equal(created.profile.hasSecurityQuestion, false, "Security question not yet configured");

  // User logs in with temporary password
  const verified = await verifyServerAccountCredentials(provisionUsername, temporaryPassword);
  assert.equal(verified.ok, true, "Temporary password allows authentication");
  if (verified.ok) {
    assert.equal(verified.profile.mustChangePassword, true);
  }

  // User completes initial setup (changes password + sets security question)
  const newPermanentPassword = "PermanentPassword2026!";
  const securityAnswer = "St. Jude Academy";

  const setupRes = completeInitialServerAccountSetup(
    created.profile.id,
    newPermanentPassword,
    PREDEFINED_SECURITY_QUESTIONS[0],
    securityAnswer,
  );

  assert.equal(setupRes.ok, true);

  // Verify updated status
  const updatedAccount = findServerAccountById(created.profile.id);
  assert.ok(updatedAccount);
  assert.equal(updatedAccount?.mustChangePassword, false, "mustChangePassword cleared after initial setup");
  assert.equal(updatedAccount?.hasSecurityQuestion, true, "hasSecurityQuestion confirmed");

  // Old temporary password no longer works
  const oldLogin = await verifyServerAccountCredentials(provisionUsername, temporaryPassword);
  assert.equal(oldLogin.ok, false, "Old temporary password rejected after setup");

  // New permanent password works
  const newLogin = await verifyServerAccountCredentials(provisionUsername, newPermanentPassword);
  assert.equal(newLogin.ok, true, "New permanent password logs in successfully");
});

test("Normal password recovery using security question and answer", async () => {
  const recoveryUsername = `recover_${Date.now()}`;
  const initialPassword = "InitialPassword2026!";

  const created = createServerAccountProfile({
    username: recoveryUsername,
    fullName: "Recovery Test User",
    role: "secretary",
    temporaryPassword: initialPassword,
  });
  assert.ok(created.ok);
  if (!created.ok) return;

  // Complete setup with security question
  const question = "What was the name of your first pet?";
  const answer = "Bantay The Brave Dog";
  completeInitialServerAccountSetup(
    created.profile.id,
    "SecurePetPassword2026!",
    question,
    answer,
  );

  // Step 1: User queries forgot-password by username
  const userRecoveryState = getServerAccountRecoveryState(recoveryUsername);
  assert.equal(userRecoveryState.status, "security_question");
  assert.equal(userRecoveryState.question, question);

  // Step 2: Answer verification (strictly case-insensitive throughout RouteX)
  const lowerCaseAnswer = verifyServerAccountSecurityAnswer(recoveryUsername, "bantay the brave dog");
  assert.equal(lowerCaseAnswer.ok, true, "Security answer accepts lowercase equivalent");

  const upperCaseAnswer = verifyServerAccountSecurityAnswer(recoveryUsername, "BANTAY THE BRAVE DOG");
  assert.equal(upperCaseAnswer.ok, true, "Security answer accepts uppercase equivalent");

  const mixedCaseAnswer = verifyServerAccountSecurityAnswer(recoveryUsername, "bAnTaY tHe BrAvE dOg");
  assert.equal(mixedCaseAnswer.ok, true, "Security answer accepts mixed-case equivalent");

  // Incorrect answer is rejected
  const wrongAnswer = verifyServerAccountSecurityAnswer(recoveryUsername, "Incorrect Answer");
  assert.equal(wrongAnswer.ok, false, "Incorrect security answer is rejected");

  // Accidental leading and trailing whitespace is trimmed
  const correctTrimmedAnswer = verifyServerAccountSecurityAnswer(recoveryUsername, "  bantay the brave dog  ");
  assert.equal(correctTrimmedAnswer.ok, true, "Leading/trailing whitespace trimmed and lowercased consistently");
  assert.ok(correctTrimmedAnswer.resetToken, "Returns single-use reset token");

  // Step 3: Reset password with token
  const brandNewPassword = "RecoveredBrandNew2026!";
  const resetRes = resetServerAccountPasswordWithToken(
    recoveryUsername,
    correctTrimmedAnswer.resetToken!,
    brandNewPassword,
    "security_question",
  );
  assert.equal(resetRes.ok, true);

  // Token consumed: cannot reuse
  const reuseRes = resetServerAccountPasswordWithToken(
    recoveryUsername,
    correctTrimmedAnswer.resetToken!,
    "AnotherPassword2026!",
    "security_question",
  );
  assert.equal(reuseRes.ok, false, "Reset token is single-use and cannot be reused");

  // User can now log in with brand new password
  const brandNewLogin = await verifyServerAccountCredentials(recoveryUsername, brandNewPassword);
  assert.equal(brandNewLogin.ok, true, "User logs in with recovered password");
});

test("Case-insensitive security question answer verification and legacy seed compatibility", () => {
  // 1. Seed accounts can be verified with case variations (Laguna, laguna, LAGUNA, lAgUnA)
  const opsLower = verifyServerAccountSecurityAnswer("operations", "laguna");
  assert.equal(opsLower.ok, true, "Seeded account verified with lowercase answer");

  const opsUpper = verifyServerAccountSecurityAnswer("operations", "LAGUNA");
  assert.equal(opsUpper.ok, true, "Seeded account verified with uppercase answer");

  const opsMixed = verifyServerAccountSecurityAnswer("operations", "LaGuNa");
  assert.equal(opsMixed.ok, true, "Seeded account verified with mixed-case answer");

  // 2. Incorrect answer is rejected
  const opsWrong = verifyServerAccountSecurityAnswer("operations", "Manila");
  assert.equal(opsWrong.ok, false, "Incorrect answer for seeded account rejected");

  // 3. User setup with 'Manila' validates and matches 'manila', 'MANILA', 'mAnIlA'
  const testUser = createServerAccountProfile({
    username: `case_test_${Date.now()}`,
    fullName: "Case Insensitive User",
    role: "operations",
    temporaryPassword: "InitialPassword2026!",
  });
  assert.ok(testUser.ok);
  if (testUser.ok) {
    completeInitialServerAccountSetup(
      testUser.profile.id,
      "PermanentPass2026!",
      "What city were you born in?",
      "Manila",
    );
    assert.equal(verifyServerAccountSecurityAnswer(testUser.profile.username, "manila").ok, true);
    assert.equal(verifyServerAccountSecurityAnswer(testUser.profile.username, "MANILA").ok, true);
    assert.equal(verifyServerAccountSecurityAnswer(testUser.profile.username, "mAnIlA").ok, true);
    assert.equal(verifyServerAccountSecurityAnswer(testUser.profile.username, "  Manila  ").ok, true);
    assert.equal(verifyServerAccountSecurityAnswer(testUser.profile.username, "Cebu").ok, false);
  }
});

test("Admin-assisted password recovery workflow", async () => {
  const adminAssistedUsername = `admin_assist_${Date.now()}`;
  const initialPassword = "AdminAssistInitial2026!";

  const created = createServerAccountProfile({
    username: adminAssistedUsername,
    fullName: "Assisted User",
    role: "finance",
    temporaryPassword: initialPassword,
  });
  assert.ok(created.ok);
  if (!created.ok) return;

  // Admin authorizes password recovery
  const authRes = authorizeServerAccountReset(created.profile.id, "admin");
  assert.equal(authRes.ok, true);

  // Check user recovery state: detects Admin-authorized recovery
  const recoveryState = getServerAccountRecoveryState(adminAssistedUsername);
  assert.equal(recoveryState.status, "admin_authorized");
  assert.ok(recoveryState.recoveryToken, "Generates recovery token without asking security question");

  // User resets password directly without security question
  const freshPassword = "FreshAssistedPassword2026!";
  const resetRes = resetServerAccountPasswordWithToken(
    adminAssistedUsername,
    recoveryState.recoveryToken!,
    freshPassword,
    "admin",
  );
  assert.equal(resetRes.ok, true);

  // Authorization token is consumed
  const postResetState = getServerAccountRecoveryState(adminAssistedUsername);
  assert.notEqual(postResetState.status, "admin_authorized", "Recovery authorization consumed after reset");

  // User can log in with new password
  const loginRes = await verifyServerAccountCredentials(adminAssistedUsername, freshPassword);
  assert.equal(loginRes.ok, true, "User successfully logs in after Admin-authorized reset");
});

test("Username self-management under Account Settings", async () => {
  const user = findServerAccountByUsername("hr");
  assert.ok(user);
  if (!user) return;

  const currentPassword = "humanresources";

  // 1. Valid username change
  const newUsername = `hr_updated_${Date.now()}`;
  const updateRes = updateServerAccountUsername(user.id, newUsername);
  assert.equal(updateRes.ok, true);

  // Verify username updated
  const updatedUser = findServerAccountById(user.id);
  assert.equal(updatedUser?.username, newUsername);
  assert.equal(updatedUser?.role, "hr", "Role must be preserved");

  // Verify login with new username
  const loginNew = await verifyServerAccountCredentials(newUsername, currentPassword);
  assert.equal(loginNew.ok, true, "Can log in with updated username");

  // 2. Reject duplicate username
  const duplicateRes = updateServerAccountUsername(user.id, "admin");
  assert.equal(duplicateRes.ok, false);
  assert.ok(duplicateRes.message.includes("already taken"));

  // Restore username back to jxleners
  updateServerAccountUsername(user.id, "jxleners");
});

test("Password self-management under Account Settings", async () => {
  const user = findServerAccountByUsername("secretary");
  assert.ok(user);
  if (!user) return;

  const currentPassword = "secretary";
  const newPassword = "UpdatedSecPassword2026!";

  // Verify current password check
  assert.equal(verifyServerAccountCurrentPassword(user.id, "WrongPassword123!"), false);
  assert.equal(verifyServerAccountCurrentPassword(user.id, currentPassword), true);

  // Reject invalid new password (no numbers)
  const invalidRes = updateServerAccountPassword(user.id, "NoNumbersHere");
  assert.equal(invalidRes.ok, false);

  // Successful password change
  const successRes = updateServerAccountPassword(user.id, newPassword);
  assert.equal(successRes.ok, true);

  // Verify new password logs in
  const newLogin = await verifyServerAccountCredentials("secretary", newPassword);
  assert.equal(newLogin.ok, true);

  // Restore password
  updateServerAccountPassword(user.id, currentPassword);
});

test("Contact info self-management and records preservation", async () => {
  const user = findServerAccountByUsername("admin");
  assert.ok(user);
  if (!user) return;

  assert.equal(user.phoneNumber, "09171234567");
  assert.equal(user.email, "adrianmangampat@gmail.com");

  // Invalid email rejected
  const badEmailRes = updateServerAccountContact(user.id, "invalid-email", "+63 999 888 7777");
  assert.equal(badEmailRes.ok, false);

  // Invalid phone rejected
  const badPhoneRes = updateServerAccountContact(user.id, "admin-new@routex.local", "123");
  assert.equal(badPhoneRes.ok, false);

  // Valid update succeeds
  const updatedRes = updateServerAccountContact(user.id, "admin.shinryu@routex.ph", "+63 999 111 2222");
  assert.equal(updatedRes.ok, true);
  if (updatedRes.ok) {
    assert.equal(updatedRes.profile.email, "admin.shinryu@routex.ph");
    assert.equal(updatedRes.profile.phoneNumber, "09991112222");
  }

  // Restore admin contact info
  updateServerAccountContact(user.id, "adrianmangampat@gmail.com", "09171234567");
});

test("Password recovery works using registered email address (case-insensitive)", async () => {
  const state = getServerAccountRecoveryState("ZeanKurt@gmail.com");
  assert.equal(state.status, "security_question");
  assert.ok(state.question);

  const verified = verifyServerAccountSecurityAnswer("zeankurt@gmail.com", "Laguna");
  assert.equal(verified.ok, true);
  if (!verified.ok) return;

  const resetRes = resetServerAccountPasswordWithToken(
    "zeankurt@gmail.com",
    verified.resetToken,
    "RecoveredByEmail2026!",
    "security_question",
  );
  assert.equal(resetRes.ok, true);

  const loginRes = await verifyServerAccountCredentials("ze.ku", "RecoveredByEmail2026!");
  assert.equal(loginRes.ok, true);

  // Restore original password
  const sec = findServerAccountByUsername("secretary");
  if (sec) updateServerAccountPassword(sec.id, "secretary");
});
