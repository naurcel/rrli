import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

import { recordAuditEntry } from "@/lib/audit/server-audit-store";
import { hashWithArgon2id, verifyWithArgon2id } from "@/lib/auth/argon2id";
import {
  checkRecoveryUserSchema,
  resetPasswordWithTokenSchema,
  verifyBackupKeySchema,
  verifySecurityAnswerSchema,
} from "@/lib/auth/auth-schemas";
import {
  evaluatePasswordCriteria,
  generateBackupKey,
  normalizeBackupKey,
  normalizeSecurityAnswer,
} from "@/lib/auth/password-policy";
import { checkRateLimit, resetRateLimit } from "@/lib/auth/rate-limiter";
import {
  findServerAccountByUsernameOrEmail,
  getServerAccountRecoveryState,
  resetServerAccountPasswordWithToken,
  verifyServerAccountBackupKey,
  verifyServerAccountSecurityAnswer,
} from "@/lib/auth/server-account-store";
import { isProductionEnvironment, isSupabaseAdminConfigured } from "@/lib/config/env";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

type SupabaseRecoveryProfile = {
  id: string;
  email: string;
  username: string;
  normalized_username: string;
  is_active: boolean;
  is_permanently_deleted: boolean;
  security_question: string | null;
  security_answer_hash: string | null;
  backup_key_hash: string | null;
  recovery_authorized_at: string | null;
  recovery_expires_at: string | null;
  recovery_token_hash: string | null;
};

async function findSupabaseRecoveryProfile(
  identifier: string,
): Promise<SupabaseRecoveryProfile | null> {
  if (!isSupabaseAdminConfigured()) return null;
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return null;

  try {
    const adminSupabase = createAdminSupabaseClient();
    const columns =
      "id, email, username, normalized_username, is_active, is_permanently_deleted, security_question, security_answer_hash, backup_key_hash, recovery_authorized_at, recovery_expires_at, recovery_token_hash";

    const byUsername = await adminSupabase
      .from("user_profiles")
      .select(columns)
      .eq("normalized_username", normalized)
      .maybeSingle();

    if (byUsername.data) {
      return byUsername.data as SupabaseRecoveryProfile;
    }

    const byEmail = await adminSupabase
      .from("user_profiles")
      .select(columns)
      .ilike("email", normalized)
      .maybeSingle();

    return (byEmail.data as SupabaseRecoveryProfile | null) ?? null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "check-user";

  // 1. Check recovery options for an email address or username
  if (action === "check-user") {
    const parsed = checkRecoveryUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: "Enter your registered email address." },
        { status: 400 },
      );
    }

    const rawIdentifier = (parsed.data.email || parsed.data.username || "").trim();

    // Primary production path: Supabase user_profiles
    const supaProfile = await findSupabaseRecoveryProfile(rawIdentifier);
    if (supaProfile) {
      if (!supaProfile.is_active || supaProfile.is_permanently_deleted) {
        return NextResponse.json(
          {
            ok: false,
            code: "USER_NOT_FOUND",
            message:
              "If an active RouteX account matches that email address, recovery options have been loaded. Otherwise, contact an Administrator.",
          },
          { status: 404 },
        );
      }

      const hasBackupKey = Boolean(supaProfile.backup_key_hash);
      const hasSecurityQuestion = Boolean(
        supaProfile.security_question && supaProfile.security_answer_hash,
      );

      if (
        supaProfile.recovery_expires_at &&
        new Date(supaProfile.recovery_expires_at).getTime() > Date.now()
      ) {
        const recoveryToken = randomBytes(24).toString("base64url");
        const adminSupabase = createAdminSupabaseClient();
        await adminSupabase
          .from("user_profiles")
          .update({
            recovery_token_hash: hashWithArgon2id(recoveryToken),
            updated_at: new Date().toISOString(),
          })
          .eq("id", supaProfile.id);

        return NextResponse.json({
          ok: true,
          mode: "admin_authorized",
          recoveryToken,
          hasBackupKey,
          hasSecurityQuestion,
          message: "An Administrator has authorized direct password recovery for this account.",
        });
      }

      if (hasSecurityQuestion) {
        return NextResponse.json({
          ok: true,
          mode: "security_question",
          question: supaProfile.security_question,
          hasBackupKey,
          hasSecurityQuestion: true,
        });
      }

      if (hasBackupKey) {
        return NextResponse.json({
          ok: true,
          mode: "backup_key",
          hasBackupKey: true,
          hasSecurityQuestion: false,
        });
      }

      return NextResponse.json({
        ok: false,
        code: "NO_SECURITY_QUESTION",
        message:
          "No security question or backup key has been configured for this account. Please contact an Administrator to authorize a password reset.",
      });
    }

    // Local/dev fallback (never used for recovery if production Supabase is authoritative and user wasn't found)
    if (isProductionEnvironment() && isSupabaseAdminConfigured()) {
      return NextResponse.json(
        {
          ok: false,
          code: "USER_NOT_FOUND",
          message:
            "If an active RouteX account matches that email address, recovery options have been loaded. Otherwise, contact an Administrator.",
        },
        { status: 404 },
      );
    }

    const recoveryState = getServerAccountRecoveryState(rawIdentifier);

    if (recoveryState.status === "admin_authorized") {
      return NextResponse.json({
        ok: true,
        mode: "admin_authorized",
        recoveryToken: recoveryState.recoveryToken,
        hasBackupKey: recoveryState.hasBackupKey,
        hasSecurityQuestion: recoveryState.hasSecurityQuestion,
        message: "An Administrator has authorized direct password recovery for this account.",
      });
    }

    if (recoveryState.status === "security_question" || recoveryState.status === "backup_key") {
      return NextResponse.json({
        ok: true,
        mode: recoveryState.status,
        question: recoveryState.question,
        hasBackupKey: recoveryState.hasBackupKey,
        hasSecurityQuestion: recoveryState.hasSecurityQuestion,
      });
    }

    if (recoveryState.status === "no_recovery_configured") {
      return NextResponse.json({
        ok: false,
        code: "NO_SECURITY_QUESTION",
        message:
          "No security question or backup key has been configured for this account. Please contact an Administrator to authorize a password reset.",
      });
    }

    return NextResponse.json(
      {
        ok: false,
        code: "USER_NOT_FOUND",
        message:
          "If an active RouteX account matches that email address, recovery options have been loaded. Otherwise, contact an Administrator.",
      },
      { status: 404 },
    );
  }

  // 2. Verify emergency backup key
  if (action === "verify-backup-key") {
    const parsed = verifyBackupKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: "Email and emergency backup key are required." },
        { status: 400 },
      );
    }

    const identifier = (parsed.data.email || parsed.data.username || "").trim();
    const backupKey = parsed.data.backupKey;
    const rateLimitKey = `backup-key:${identifier.toLowerCase()}`;

    const rateLimit = checkRateLimit(rateLimitKey, 3, 5 * 60 * 1000, 10 * 60 * 1000);
    if (!rateLimit.allowed) {
      recordAuditEntry({
        actorId: "system",
        actorEmail: identifier.includes("@") ? identifier : `${identifier}@routex.local`,
        action: "user.recovery_lockout",
        entityType: "user",
        entityId: identifier,
        summary: `Account password recovery locked due to multiple failed backup key attempts.`,
      });

      return NextResponse.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          message: `Too many failed backup key attempts. Please wait ${rateLimit.retryAfterSec ?? 600} seconds or contact an Administrator.`,
        },
        { status: 429 },
      );
    }

    const supaProfile = await findSupabaseRecoveryProfile(identifier);
    if (supaProfile) {
      if (!supaProfile.is_active || supaProfile.is_permanently_deleted || !supaProfile.backup_key_hash) {
        return NextResponse.json(
          {
            ok: false,
            code: "INVALID_BACKUP_KEY",
            message: "No emergency backup key is configured for this account.",
          },
          { status: 401 },
        );
      }

      const normalizedKey = normalizeBackupKey(backupKey);
      if (!normalizedKey || !verifyWithArgon2id(normalizedKey, supaProfile.backup_key_hash)) {
        recordAuditEntry({
          actorId: supaProfile.id,
          actorEmail: supaProfile.email,
          action: "user.recovery_failed",
          entityType: "user",
          entityId: supaProfile.id,
          summary: `Failed backup key recovery attempt for '${supaProfile.username}'.`,
        });
        return NextResponse.json(
          {
            ok: false,
            code: "INVALID_BACKUP_KEY",
            message: "The emergency backup key entered is incorrect.",
          },
          { status: 401 },
        );
      }

      const resetToken = randomBytes(24).toString("base64url");
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const adminSupabase = createAdminSupabaseClient();
      await adminSupabase
        .from("user_profiles")
        .update({
          backup_key_hash: null,
          backup_key_used_at: nowIso,
          recovery_token_hash: hashWithArgon2id(resetToken),
          recovery_expires_at: expiresAt,
          updated_at: nowIso,
        })
        .eq("id", supaProfile.id);

      recordAuditEntry({
        actorId: supaProfile.id,
        actorEmail: supaProfile.email,
        action: "user.backup_key_consumed",
        entityType: "user",
        entityId: supaProfile.id,
        summary: `Emergency backup key consumed for user '${supaProfile.username}'. Key was invalidated.`,
      });

      resetRateLimit(rateLimitKey);
      return NextResponse.json({ ok: true, resetToken });
    }

    const verification = verifyServerAccountBackupKey(identifier, backupKey);
    if (!verification.ok) {
      recordAuditEntry({
        actorId: "system",
        actorEmail: identifier.includes("@") ? identifier : `${identifier}@routex.local`,
        action: "user.recovery_failed",
        entityType: "user",
        entityId: identifier,
        summary: `Failed backup key recovery attempt for '${identifier}'.`,
      });

      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_BACKUP_KEY",
          message: verification.message,
        },
        { status: 401 },
      );
    }

    resetRateLimit(rateLimitKey);
    return NextResponse.json({
      ok: true,
      resetToken: verification.resetToken,
    });
  }

  // 3. Verify security answer
  if (action === "verify-answer") {
    const parsed = verifySecurityAnswerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: "Email and security answer are required." },
        { status: 400 },
      );
    }

    const identifier = (parsed.data.email || parsed.data.username || "").trim();
    const answer = parsed.data.answer;
    const rateLimitKey = `security-answer:${identifier.toLowerCase()}`;

    const rateLimit = checkRateLimit(rateLimitKey, 3, 5 * 60 * 1000, 10 * 60 * 1000);
    if (!rateLimit.allowed) {
      recordAuditEntry({
        actorId: "system",
        actorEmail: identifier.includes("@") ? identifier : `${identifier}@routex.local`,
        action: "user.recovery_lockout",
        entityType: "user",
        entityId: identifier,
        summary: `Account password recovery locked due to multiple failed security answer attempts.`,
      });

      return NextResponse.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          message: `Too many failed security answer attempts. Please wait ${rateLimit.retryAfterSec ?? 600} seconds or contact an Administrator.`,
        },
        { status: 429 },
      );
    }

    const supaProfile = await findSupabaseRecoveryProfile(identifier);
    if (supaProfile) {
      const normalizedAnswer = normalizeSecurityAnswer(answer);
      const isValid =
        supaProfile.is_active &&
        !supaProfile.is_permanently_deleted &&
        Boolean(supaProfile.security_answer_hash) &&
        Boolean(normalizedAnswer) &&
        (verifyWithArgon2id(normalizedAnswer, supaProfile.security_answer_hash!) ||
          verifyWithArgon2id(answer.trim(), supaProfile.security_answer_hash!));

      if (!isValid) {
        recordAuditEntry({
          actorId: supaProfile.id,
          actorEmail: supaProfile.email,
          action: "user.recovery_failed",
          entityType: "user",
          entityId: supaProfile.id,
          summary: `Failed security question recovery attempt for '${supaProfile.username}'.`,
        });

        return NextResponse.json(
          {
            ok: false,
            code: "INVALID_ANSWER",
            message: "The security answer you entered is incorrect.",
          },
          { status: 401 },
        );
      }

      const resetToken = randomBytes(24).toString("base64url");
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const adminSupabase = createAdminSupabaseClient();
      await adminSupabase
        .from("user_profiles")
        .update({
          recovery_token_hash: hashWithArgon2id(resetToken),
          recovery_expires_at: expiresAt,
          updated_at: nowIso,
        })
        .eq("id", supaProfile.id);

      resetRateLimit(rateLimitKey);
      return NextResponse.json({ ok: true, resetToken });
    }

    const verification = verifyServerAccountSecurityAnswer(identifier, answer);
    if (!verification.ok) {
      recordAuditEntry({
        actorId: "system",
        actorEmail: identifier.includes("@") ? identifier : `${identifier}@routex.local`,
        action: "user.recovery_failed",
        entityType: "user",
        entityId: identifier,
        summary: `Failed security question recovery attempt for '${identifier}'.`,
      });

      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_ANSWER",
          message: "The security answer you entered is incorrect.",
        },
        { status: 401 },
      );
    }

    resetRateLimit(rateLimitKey);
    return NextResponse.json({
      ok: true,
      resetToken: verification.resetToken,
    });
  }

  // 4. Reset password using valid single-use token (verified Security Answer, Backup Key, or Admin authorization)
  if (action === "reset") {
    const parsed = resetPasswordWithTokenSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          message: parsed.error.issues[0]?.message ?? "Invalid password reset request.",
        },
        { status: 400 },
      );
    }

    const identifier = (parsed.data.email || parsed.data.username || "").trim();
    const { token, newPassword, confirmPassword, mode } = parsed.data;

    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { ok: false, message: "New passwords do not match." },
        { status: 400 },
      );
    }

    const supaProfile = await findSupabaseRecoveryProfile(identifier);
    if (supaProfile) {
      if (!supaProfile.is_active || supaProfile.is_permanently_deleted) {
        return NextResponse.json(
          { ok: false, message: "Account is inactive or not found." },
          { status: 400 },
        );
      }

      if (
        !supaProfile.recovery_token_hash ||
        !supaProfile.recovery_expires_at ||
        new Date(supaProfile.recovery_expires_at).getTime() < Date.now() ||
        !verifyWithArgon2id(token, supaProfile.recovery_token_hash)
      ) {
        return NextResponse.json(
          { ok: false, message: "Invalid or expired recovery token." },
          { status: 400 },
        );
      }

      const pwdValidation = evaluatePasswordCriteria(newPassword);
      if (!pwdValidation.isValid) {
        return NextResponse.json(
          { ok: false, message: pwdValidation.errors[0] || "Password does not meet criteria." },
          { status: 400 },
        );
      }

      const adminSupabase = createAdminSupabaseClient();
      const { error: authUpdateError } = await adminSupabase.auth.admin.updateUserById(
        supaProfile.id,
        { password: newPassword },
      );
      if (authUpdateError) {
        return NextResponse.json(
          { ok: false, message: authUpdateError.message || "Failed to update password in Supabase Auth." },
          { status: 500 },
        );
      }

      const nowIso = new Date().toISOString();
      let replacementBackupKey: string | undefined;
      const profileUpdates: Record<string, unknown> = {
        must_change_password: false,
        password_changed_at: nowIso,
        recovery_token_hash: null,
        recovery_expires_at: null,
        recovery_authorized_at: null,
        updated_at: nowIso,
      };

      if (mode === "backup_key") {
        replacementBackupKey = generateBackupKey();
        profileUpdates.backup_key_hash = hashWithArgon2id(normalizeBackupKey(replacementBackupKey));
        profileUpdates.backup_key_generated_at = nowIso;
      }

      await adminSupabase
        .from("user_profiles")
        .update(profileUpdates)
        .eq("id", supaProfile.id);

      // Keep local mirror in sync if present in dev/hybrid mode
      try {
        resetServerAccountPasswordWithToken(identifier, token, newPassword, mode);
      } catch {
        // Ignore if not in local store
      }

      recordAuditEntry({
        actorId: supaProfile.id,
        actorEmail: supaProfile.email,
        action:
          mode === "admin"
            ? "user.recovery_completed_admin"
            : mode === "backup_key"
            ? "user.recovery_completed_backup_key"
            : "user.password_recovered",
        entityType: "user",
        entityId: supaProfile.id,
        summary:
          mode === "admin"
            ? `User completed Admin-authorized password recovery for '${supaProfile.username}'.`
            : mode === "backup_key"
            ? `User completed emergency backup-key password recovery for '${supaProfile.username}'. Replacement key issued.`
            : `User completed self-service security question password recovery for '${supaProfile.username}'.`,
        changes: {
          mode,
          identifier,
          recoveryCompletedAt: nowIso,
        },
      });

      return NextResponse.json({
        ok: true,
        replacementBackupKey,
        message: "Your password has been successfully reset. You can now log in with your new password.",
      });
    }

    const resetResult = resetServerAccountPasswordWithToken(
      identifier,
      token,
      newPassword,
      mode,
    );

    if (!resetResult.ok) {
      return NextResponse.json(
        { ok: false, message: resetResult.message },
        { status: 400 },
      );
    }

    const targetUser = findServerAccountByUsernameOrEmail(identifier);

    recordAuditEntry({
      actorId: targetUser?.id || "unknown",
      actorEmail: targetUser?.email || identifier,
      action:
        mode === "admin"
          ? "user.recovery_completed_admin"
          : mode === "backup_key"
          ? "user.recovery_completed_backup_key"
          : "user.password_recovered",
      entityType: "user",
      entityId: targetUser?.id || identifier,
      summary:
        mode === "admin"
          ? `User completed Admin-authorized password recovery for '${identifier}'.`
          : mode === "backup_key"
          ? `User completed emergency backup-key password recovery for '${identifier}'. Replacement key issued.`
          : `User completed self-service security question password recovery for '${identifier}'.`,
      changes: {
        mode,
        identifier,
        recoveryCompletedAt: new Date().toISOString(),
      },
    });

    return NextResponse.json({
      ok: true,
      replacementBackupKey: resetResult.replacementBackupKey,
      message: "Your password has been successfully reset. You can now log in with your new password.",
    });
  }

  return NextResponse.json({ ok: false, message: "Unsupported action." }, { status: 400 });
}
