"use client";

import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { useAuthenticatedActor } from "@/components/auth-context";
import { OperationalTopbar } from "@/components/operational-topbar";
import { PasswordCriteriaList } from "@/components/password-criteria-list";
import { RoundedSelect, type SelectOption } from "@/components/rounded-select";
import { resetAllScrollPositions } from "@/components/route-scroll-to-top";
import {
  applyDesignPreferences,
  applyTheme,
  DESIGN_PREFERENCES_EVENT,
  type DesignPreferences,
  getDesignPreferencesStorageKey,
  getThemeStorageKey,
  loadDesignPreferences,
  loadTheme,
  resetDesignPreferences,
  ROUTEX_THEME_CHANGED_EVENT,
} from "@/components/design-preferences";
import {
  getDefaultAvatarUrl,
  getProfileStorageKey,
  getUserInitials,
  PROFILE_PHOTO_EVENT,
  validateAndReadProfilePhotoFile,
} from "@/components/profile-photo";
import { ProfilePhotoCropperModal } from "@/components/profile-photo-cropper";
import { formatPhoneNumber } from "@/lib/format";
import { getBackupKeyState, type BackupKeyStatus } from "@/lib/auth/backup-key-status";
import {
  evaluatePasswordCriteria,
  normalizeSecurityAnswer,
  PREDEFINED_SECURITY_QUESTIONS,
  validateUsernameFormat,
} from "@/lib/auth/password-policy";
import {
  formatDateRange,
  GlobalDateRangePicker,
  toDateKey,
  useGlobalDateRange,
  type DateRange,
} from "@/components/global-date-range-picker";
import { ReportsDataExportTab } from "@/components/reports-data-export-tab";
import {
  invalidatePersistedDeliveriesCache,
  usePersistedDeliveries,
} from "@/features/deliveries/use-persisted-deliveries";
import { clearBrowserPreviewDeliveries } from "@/features/deliveries/browser-preview-deliveries";
import {
  clearBrowserPreviewExpenses,
  readBrowserPreviewExpenses,
  ROUTEX_COMPANY_EXPENSES_CHANGED,
} from "@/features/finance/browser-preview-expenses";
import type { CompanyExpense } from "@/features/finance/company-expense-domain";
import {
  canAccessDataExportTab,
  canApproveDataExports,
  type DataExportRequest,
  ROUTEX_EXPORT_REQUESTS_CHANGED,
} from "@/features/reports/data-export-engine";

const SECURITY_QUESTION_OPTIONS: readonly SelectOption[] = [
  ...PREDEFINED_SECURITY_QUESTIONS.map((q) => ({
    value: q,
    label: q,
  })),
  {
    value: "custom",
    label: "Enter custom question…",
  },
];

const ABOUT_ROUTEX_PARAGRAPHS = [
  "RouteX is a logistics management system developed for Redeemed Route Logistics Inc. to support the company's daily operations through a centralized digital platform.",
  "Designed around the organization's operational needs, the system aims to provide a more organized and accessible way of managing business information. It brings together relevant operational records and information in one place, helping reduce reliance on scattered documents, spreadsheets, and manual recordkeeping.",
  "RouteX was developed to address the challenges of managing logistics operations where accurate information, proper coordination, and efficient record management are essential. By providing a unified digital environment, it helps make information easier to access, maintain, and review, supporting better visibility across the organization's operations.",
  "The system is intended for internal use by authorized personnel of Redeemed Route Logistics Inc. Its development is guided by the company's actual workflows and requirements, with an emphasis on usability, information accuracy, and operational efficiency.",
  "As the organization's needs evolve, RouteX may continue to undergo improvements and refinements to ensure that it remains relevant and useful to its intended users.",
] as const;

const ABOUT_SYSTEM_INFO = [
  { label: "System Name", value: "RouteX" },
  { label: "Version", value: "1.0" },
  { label: "Developed by", value: "RouteX" },
  { label: "Organization", value: "Redeemed Route Logistics Inc." },
] as const;

export default function SettingsPage() {
  const actor = useAuthenticatedActor();
  const [currentUsername, setCurrentUsername] = useState(actor.username);
  const [currentEmail, setCurrentEmail] = useState(actor.email);
  const [currentPhone, setCurrentPhone] = useState(formatPhoneNumber(actor.phoneNumber) || "09171234567");

  // Profile Photo state
  const [currentAvatar, setCurrentAvatar] = useState<string | null>(() => {
    return actor.avatarUrl ?? getDefaultAvatarUrl(actor.username);
  });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [lastRawPhotoUrl, setLastRawPhotoUrl] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoFeedback, setPhotoFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  // Change Contact Details form (Email & Phone Number)
  const [contactEmail, setContactEmail] = useState(actor.email);
  const [contactPhone, setContactPhone] = useState(formatPhoneNumber(actor.phoneNumber) || "09171234567");
  const [contactPassword, setContactPassword] = useState("");
  const [contactFeedback, setContactFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [contactSubmitting, setContactSubmitting] = useState(false);

  // Change Username form
  const [newUsername, setNewUsername] = useState("");
  const [usernamePassword, setUsernamePassword] = useState("");
  const [usernameFeedback, setUsernameFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [usernameSubmitting, setUsernameSubmitting] = useState(false);

  // Change Password form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordFeedback, setPasswordFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);

  // Security Question form
  const [currentQuestion, setCurrentQuestion] = useState<string>("Not yet configured");
  const [selectedQuestion, setSelectedQuestion] = useState<string>(PREDEFINED_SECURITY_QUESTIONS[0]);
  const [isCustomQuestion, setIsCustomQuestion] = useState(false);
  const [customQuestionText, setCustomQuestionText] = useState("");
  const [securityAnswer, setSecurityAnswer] = useState("");
  const [confirmSecurityAnswer, setConfirmSecurityAnswer] = useState("");
  const [securityPassword, setSecurityPassword] = useState("");
  const [securityFeedback, setSecurityFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [securitySubmitting, setSecuritySubmitting] = useState(false);

  // Emergency Backup Key state
  const [backupKeyPassword, setBackupKeyPassword] = useState("");
  const [backupKeyFeedback, setBackupKeyFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [backupKeySubmitting, setBackupKeySubmitting] = useState(false);
  const [databaseBackupDownloading, setDatabaseBackupDownloading] = useState(false);

  async function handleDownloadDatabaseBackup() {
    setDatabaseBackupDownloading(true);
    try {
      const res = await fetch("/api/admin/backup", { cache: "no-store" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(data?.message || "The backup could not be created.");
        return;
      }
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match?.[1] ?? "routex-backup.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success("Backup downloaded. Store it offline in a safe place.");
    } catch {
      toast.error("The backup could not be downloaded.");
    } finally {
      setDatabaseBackupDownloading(false);
    }
  }
  const [generatedBackupKey, setGeneratedBackupKey] = useState<string | null>(null);
  const [hasExistingBackupKey, setHasExistingBackupKey] = useState(false);
  const [backupKeyStatus, setBackupKeyStatus] = useState<BackupKeyStatus | null>(null);

  // Superadmin Clear Data state
  const [clearScopeModal, setClearScopeModal] = useState<"deliveries" | "transactions" | "all" | null>(null);
  const [clearConfirmInput, setClearConfirmInput] = useState("");
  const [clearReasonInput, setClearReasonInput] = useState("");
  const [clearSubmitting, setClearSubmitting] = useState(false);

  // Design Preferences state & Dark mode sync
  type SettingsTab = "account" | "appearance" | "security" | "export" | "about";
  const [activeTab, setActiveTab] = useState<SettingsTab>("account");

  const ALL_TIME_RANGE: DateRange = { startDate: null, endDate: null };
  const { range } = useGlobalDateRange();
  const { deliveries: allDeliveries } = usePersistedDeliveries(ALL_TIME_RANGE);
  const [companyExpenses, setCompanyExpenses] = useState<CompanyExpense[]>([]);
  const [pendingExportRequestsCount, setPendingExportRequestsCount] = useState(0);

  const canReviewExports = canApproveDataExports(actor);
  useEffect(() => {
    // Only Admins see the pending badge; requests are stored on the server.
    if (!canReviewExports) return;
    let cancelled = false;
    const syncPending = async () => {
      try {
        const res = await fetch("/api/reports/export-requests", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; requests?: DataExportRequest[] } | null;
        if (!cancelled && res.ok && data?.ok && Array.isArray(data.requests)) {
          setPendingExportRequestsCount(data.requests.filter((r) => r.status === "pending").length);
        }
      } catch {
        // Leave the badge as it was.
      }
    };
    void syncPending();
    const onChanged = () => void syncPending();
    window.addEventListener(ROUTEX_EXPORT_REQUESTS_CHANGED, onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(ROUTEX_EXPORT_REQUESTS_CHANGED, onChanged);
    };
  }, [canReviewExports]);

  useEffect(() => {
    async function fetchExpenses() {
      try {
        const res = await fetch("/api/finance/expenses?pageSize=1000");
        if (res.ok) {
          const data = await res.json();
          if (data.ok && Array.isArray(data.items)) {
            setCompanyExpenses(data.items);
            return;
          }
        }
      } catch {
        // Fallback
      }
      setCompanyExpenses(readBrowserPreviewExpenses());
    }

    fetchExpenses();

    const onExpensesChanged = () => {
      setCompanyExpenses(readBrowserPreviewExpenses());
    };
    window.addEventListener(ROUTEX_COMPANY_EXPENSES_CHANGED, onExpensesChanged);
    return () => {
      window.removeEventListener(ROUTEX_COMPANY_EXPENSES_CHANGED, onExpensesChanged);
    };
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash.replace("#", "").toLowerCase();
      if (hash === "appearance" || hash === "design" || hash === "preferences") setActiveTab("appearance");
      else if (hash === "security") setActiveTab("security");
      else if (hash === "export" || hash === "data-export") setActiveTab("export");
      else if (hash === "about") setActiveTab("about");
      else if (hash === "account") setActiveTab("account");
    }
  }, []);

  function handleSelectTab(tab: SettingsTab) {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", '#' + tab);
    }
    resetAllScrollPositions("instant");
  }

  useEffect(() => {
    resetAllScrollPositions("instant");
    const frameId = requestAnimationFrame(() => resetAllScrollPositions("instant"));
    const timerId = setTimeout(() => resetAllScrollPositions("instant"), 30);
    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
    };
  }, [activeTab]);

  // Preferences state & Dark mode sync (strictly scoped to actor.id)
  const [preferences, setPreferences] = useState<DesignPreferences>(() =>
    loadDesignPreferences(actor.id)
  );
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(loadTheme(actor.id) === "dark");

    const currentPrefs = loadDesignPreferences(actor.id);
    setPreferences(currentPrefs);
    applyDesignPreferences(currentPrefs, actor.id);

    function handlePrefsChange(e: Event) {
      const ce = e as CustomEvent<DesignPreferences>;
      if (ce.detail) {
        setPreferences(ce.detail);
      }
    }

    function handleThemeChange(e: Event) {
      const ce = e as CustomEvent<"light" | "dark">;
      if (ce.detail) {
        setIsDark(ce.detail === "dark");
      }
    }

    function handleStorage(e: StorageEvent) {
      if (e.key === getThemeStorageKey(actor.id) && e.newValue) {
        setIsDark(e.newValue === "dark");
      }
      if (e.key === getDesignPreferencesStorageKey(actor.id)) {
        const next = loadDesignPreferences(actor.id);
        setPreferences(next);
        applyDesignPreferences(next, actor.id);
      }
    }

    window.addEventListener(DESIGN_PREFERENCES_EVENT, handlePrefsChange);
    window.addEventListener(ROUTEX_THEME_CHANGED_EVENT, handleThemeChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(DESIGN_PREFERENCES_EVENT, handlePrefsChange);
      window.removeEventListener(ROUTEX_THEME_CHANGED_EVENT, handleThemeChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [actor.id]);

  function handleUpdatePreferences(partial: Partial<DesignPreferences>) {
    const next: DesignPreferences = {
      ...preferences,
      ...partial,
    };
    setPreferences(next);
    applyDesignPreferences(next, actor.id);
  }

  function handleResetPreferences() {
    const defaults = resetDesignPreferences(actor.id);
    setPreferences(defaults);
    applyTheme("light", actor.id);
    setIsDark(false);
  }

  function handleToggleTheme() {
    setIsDark((prev) => {
      const next = !prev;
      const nextTheme = next ? "dark" : "light";
      applyTheme(nextTheme, actor.id);
      return next;
    });
  }

  // Load fresh user data on mount & sync local storage photo
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(getProfileStorageKey(actor.id));
      if (stored) {
        setCurrentAvatar(stored);
      }
    } catch {
      // Ignore storage restrictions
    }

    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data) => {
        if (data?.ok && data.actor) {
          if (data.actor.username) setCurrentUsername(data.actor.username);
          if (data.actor.email) {
            setCurrentEmail(data.actor.email);
            setContactEmail(data.actor.email);
          }
          if (data.actor.phoneNumber) {
            const formatted = formatPhoneNumber(data.actor.phoneNumber);
            setCurrentPhone(formatted);
            setContactPhone(formatted);
          }
          if (data.actor.securityQuestion) setCurrentQuestion(data.actor.securityQuestion);
          if (data.actor.hasBackupKey) setHasExistingBackupKey(Boolean(data.actor.hasBackupKey));
          if (data.actor.avatarUrl) {
            setCurrentAvatar(data.actor.avatarUrl);
            try {
              window.localStorage.setItem(getProfileStorageKey(actor.id), data.actor.avatarUrl);
            } catch {
              // Ignore
            }
          }
        }
      })
      .catch(() => {});

    fetch("/api/auth/backup-key")
      .then((res) => res.json())
      .then((data) => {
        if (data?.ok && data.status) {
          setBackupKeyStatus(data.status as BackupKeyStatus);
          setHasExistingBackupKey(Boolean(data.status.hasBackupKey));
        }
      })
      .catch(() => {});
  }, [actor.id]);

  // Handle Profile Photo Upload / Replace (Opens interactive drag & edge cropper)
  async function handlePhotoSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setPhotoFeedback(null);

    try {
      const rawDataUrl = await validateAndReadProfilePhotoFile(file);
      setLastRawPhotoUrl(rawDataUrl);
      setCropSourceUrl(rawDataUrl);
    } catch (err) {
      setPhotoFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Error reading photo file.",
      });
    } finally {
      e.target.value = "";
    }
  }

  // Save Cropped Profile Photo (Instant Optimistic Update + Background Persist)
  async function handleSaveCroppedPhoto(dataUrl: string) {
    const previousAvatar = currentAvatar;
    setPhotoFeedback(null);

    // 1. Close cropper & update UI immediately (0ms perceived latency)
    setCropSourceUrl(null);
    setCurrentAvatar(dataUrl);
    setPreviewUrl(null);
    try {
      window.localStorage.setItem(getProfileStorageKey(actor.id), dataUrl);
    } catch {
      // Ignore
    }
    window.dispatchEvent(
      new CustomEvent(PROFILE_PHOTO_EVENT, {
        detail: { avatarUrl: dataUrl, userId: actor.id },
      }),
    );

    // 2. Persist to server in background
    setPhotoUploading(true);
    try {
      const res = await fetch("/api/auth/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update-profile-photo",
          avatarUrl: dataUrl,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message ?? "Unable to save profile photo.");
      }

      setPhotoFeedback({ tone: "success", text: "Profile picture updated successfully." });
    } catch (err) {
      // Roll back on failure
      setCurrentAvatar(previousAvatar);
      setPhotoFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Error saving photo.",
      });
    } finally {
      setPhotoUploading(false);
    }
  }

  // Handle Profile Photo Removal
  async function handleRemovePhoto() {
    setPhotoFeedback(null);
    setPhotoUploading(true);

    try {
      const res = await fetch("/api/auth/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update-profile-photo",
          avatarUrl: null,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message ?? "Unable to remove profile photo.");
      }

      const defaultAvatar = getDefaultAvatarUrl(actor.username);
      setCurrentAvatar(defaultAvatar);
      setPreviewUrl(null);
      try {
        window.localStorage.removeItem(getProfileStorageKey(actor.id));
      } catch {
        // Ignore
      }

      window.dispatchEvent(
        new CustomEvent(PROFILE_PHOTO_EVENT, {
          detail: { avatarUrl: null, userId: actor.id },
        }),
      );

      setPhotoFeedback({ tone: "success", text: "Profile picture removed." });
    } catch (err) {
      setPhotoFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Error removing photo.",
      });
    } finally {
      setPhotoUploading(false);
    }
  }

  // Handle Change Username
  async function handleUsernameSubmit(e: FormEvent) {
    e.preventDefault();
    setUsernameFeedback(null);

    const check = validateUsernameFormat(newUsername);
    if (!check.isValid) {
      setUsernameFeedback({ tone: "error", text: check.message || "Invalid username format." });
      return;
    }

    if (!usernamePassword) {
      setUsernameFeedback({ tone: "error", text: "Enter your current password to confirm username change." });
      return;
    }

    setUsernameSubmitting(true);
    try {
      const res = await fetch("/api/auth/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change-username",
          newUsername: newUsername.trim(),
          currentPassword: usernamePassword,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message ?? "Failed to update username.");
      }

      setCurrentUsername(data.profile?.username || newUsername.trim());
      setNewUsername("");
      setUsernamePassword("");
      setUsernameFeedback({ tone: "success", text: data.message ?? "Username updated successfully." });
    } catch (err) {
      setUsernameFeedback({ tone: "error", text: err instanceof Error ? err.message : "Error updating username." });
    } finally {
      setUsernameSubmitting(false);
    }
  }

  // Handle Update Contact Details (Email & Phone Number)
  async function handleContactSubmit(e: FormEvent) {
    e.preventDefault();
    setContactFeedback(null);

    const cleanEmail = contactEmail.trim().toLowerCase();
    const cleanPhone = formatPhoneNumber(contactPhone);

    if (!cleanEmail || !cleanEmail.includes("@")) {
      setContactFeedback({ tone: "error", text: "Please enter a valid email address." });
      return;
    }

    if (!cleanPhone || cleanPhone.length < 7) {
      setContactFeedback({ tone: "error", text: "Please enter a valid phone number (min 7 digits)." });
      return;
    }

    if (!contactPassword) {
      setContactFeedback({ tone: "error", text: "Enter your current password to confirm contact changes." });
      return;
    }

    setContactSubmitting(true);
    try {
      const res = await fetch("/api/auth/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update-contact",
          email: cleanEmail,
          phoneNumber: cleanPhone,
          currentPassword: contactPassword,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message ?? "Failed to update contact details.");
      }

      setCurrentEmail(data.profile?.email ?? cleanEmail);
      if (data.profile?.phoneNumber) {
        setCurrentPhone(formatPhoneNumber(data.profile.phoneNumber));
      }
      setContactPassword("");
      setContactFeedback({ tone: "success", text: data.message ?? "Contact information updated successfully." });
    } catch (err) {
      setContactFeedback({ tone: "error", text: err instanceof Error ? err.message : "Error updating contact details." });
    } finally {
      setContactSubmitting(false);
    }
  }

  // Handle Change Password
  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setPasswordFeedback(null);

    const criteria = evaluatePasswordCriteria(newPassword);
    if (!criteria.isValid) {
      setPasswordFeedback({ tone: "error", text: criteria.errors[0] || "Password does not meet criteria." });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ tone: "error", text: "New passwords do not match." });
      return;
    }

    if (!currentPassword) {
      setPasswordFeedback({ tone: "error", text: "Enter your current password." });
      return;
    }

    setPasswordSubmitting(true);
    try {
      const res = await fetch("/api/auth/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change-password",
          currentPassword,
          newPassword,
          confirmPassword,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message ?? "Failed to update password.");
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordFeedback({ tone: "success", text: "Password changed successfully." });
    } catch (err) {
      setPasswordFeedback({ tone: "error", text: err instanceof Error ? err.message : "Error updating password." });
    } finally {
      setPasswordSubmitting(false);
    }
  }

  // Handle Change Security Question
  async function handleSecurityQuestionSubmit(e: FormEvent) {
    e.preventDefault();
    setSecurityFeedback(null);

    const finalQuestion = isCustomQuestion ? customQuestionText.trim() : selectedQuestion;
    if (!finalQuestion) {
      setSecurityFeedback({ tone: "error", text: "Select or enter a security question." });
      return;
    }

    if (!securityAnswer.trim() || securityAnswer.trim().length < 2) {
      setSecurityFeedback({ tone: "error", text: "Security answer must be at least 2 characters long." });
      return;
    }

    if (normalizeSecurityAnswer(securityAnswer) !== normalizeSecurityAnswer(confirmSecurityAnswer)) {
      setSecurityFeedback({ tone: "error", text: "Security answers do not match." });
      return;
    }

    if (!securityPassword) {
      setSecurityFeedback({ tone: "error", text: "Enter your current password to save security question." });
      return;
    }

    setSecuritySubmitting(true);
    try {
      const res = await fetch("/api/auth/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change-security-question",
          question: finalQuestion,
          answer: securityAnswer.trim(),
          confirmAnswer: confirmSecurityAnswer.trim(),
          currentPassword: securityPassword,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message ?? "Failed to update security question.");
      }

      setCurrentQuestion(finalQuestion);
      setSecurityAnswer("");
      setConfirmSecurityAnswer("");
      setSecurityPassword("");
      setSecurityFeedback({ tone: "success", text: "Security question and answer saved." });
    } catch (err) {
      setSecurityFeedback({ tone: "error", text: err instanceof Error ? err.message : "Error updating security question." });
    } finally {
      setSecuritySubmitting(false);
    }
  }

  async function handleGenerateBackupKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBackupKeyFeedback(null);
    if (!backupKeyPassword) {
      setBackupKeyFeedback({ tone: "error", text: "Current password is required to generate a backup key." });
      return;
    }

    try {
      setBackupKeySubmitting(true);
      const res = await fetch("/api/auth/backup-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: backupKeyPassword }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setBackupKeyFeedback({
          tone: "error",
          text: data?.message || "Failed to generate emergency backup key.",
        });
        return;
      }

      setGeneratedBackupKey(data.backupKey);
      setHasExistingBackupKey(true);
      setBackupKeyStatus((prev) => ({
        hasBackupKey: true,
        generatedAt: typeof data.generatedAt === "string" ? data.generatedAt : new Date().toISOString(),
        usedAt: prev?.usedAt ?? null,
      }));
      setBackupKeyPassword("");
      setBackupKeyFeedback({
        tone: "success",
        text: "Emergency backup key generated successfully! Save this key now in a secure offline location.",
      });
      toast.success("Emergency backup key generated!");
    } catch {
      setBackupKeyFeedback({ tone: "error", text: "Network error generating emergency backup key." });
    } finally {
      setBackupKeySubmitting(false);
    }
  }

  async function handleConfirmClearData(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!clearScopeModal || clearSubmitting) return;
    if (clearConfirmInput.trim().toUpperCase() !== "CLEAR") {
      toast.error('Please type "CLEAR" to confirm this action.');
      return;
    }

    setClearSubmitting(true);
    try {
      const res = await fetch("/api/admin/clear-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: clearScopeModal,
          reason: clearReasonInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.message || "Failed to clear system data.");
        return;
      }

      if (clearScopeModal === "deliveries" || clearScopeModal === "all") {
        clearBrowserPreviewDeliveries();
        invalidatePersistedDeliveriesCache();
      }
      if (clearScopeModal === "transactions" || clearScopeModal === "all") {
        clearBrowserPreviewExpenses();
        setCompanyExpenses([]);
      }

      const label =
        clearScopeModal === "all"
          ? "all deliveries and finance transactions"
          : clearScopeModal === "deliveries"
            ? "all delivery records"
            : "all finance transactions";
      toast.success(`Successfully cleared ${label}.`);
      setClearScopeModal(null);
      setClearConfirmInput("");
      setClearReasonInput("");
    } catch {
      toast.error("Network error while clearing data.");
    } finally {
      setClearSubmitting(false);
    }
  }

  const activeAvatar = previewUrl || currentAvatar;
  const initials = getUserInitials(actor.fullName, actor.username);
  const cleanFullName = actor.fullName.replace(/\s*\([^)]*\)/g, "").trim() || actor.fullName;

  return (
    <>
      <OperationalTopbar contextLabel="Settings" showDateFilter={false} />

      <div className="content-wrap settings-page-wrap">
        <div className="settings-layout-grid">
          {/* Left Navigation: Clean text tabs */}
          <aside className="settings-tabs-sidebar" aria-label="Settings categories">
            <nav className="settings-tabs-list" role="tablist">
              <button
                type="button"
                role="tab"
                id="tab-account"
                aria-selected={activeTab === "account"}
                aria-controls="panel-account"
                className={`settings-tab-btn${activeTab === "account" ? " active" : ""}`}
                onClick={() => handleSelectTab("account")}
              >
                Account
              </button>
              <button
                type="button"
                role="tab"
                id="tab-appearance"
                aria-selected={activeTab === "appearance"}
                aria-controls="panel-appearance"
                className={`settings-tab-btn${activeTab === "appearance" ? " active" : ""}`}
                onClick={() => handleSelectTab("appearance")}
              >
                Preferences
              </button>
              <button
                type="button"
                role="tab"
                id="tab-security"
                aria-selected={activeTab === "security"}
                aria-controls="panel-security"
                className={`settings-tab-btn${activeTab === "security" ? " active" : ""}`}
                onClick={() => handleSelectTab("security")}
              >
                Security
              </button>
              {canAccessDataExportTab(actor) && (
                <button
                  type="button"
                  role="tab"
                  id="tab-export"
                  aria-selected={activeTab === "export"}
                  aria-controls="panel-export"
                  className={`settings-tab-btn${activeTab === "export" ? " active" : ""}`}
                  onClick={() => handleSelectTab("export")}
                  style={{ display: "inline-flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}
                >
                  <span>Export Data</span>
                  {(actor.role === "admin" || actor.isSuperadmin || actor.roles?.includes("admin")) && pendingExportRequestsCount > 0 ? (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        minWidth: "18px",
                        height: "18px",
                        padding: "0 5px",
                        borderRadius: "999px",
                        fontSize: "10.5px",
                        fontWeight: 700,
                        background: "var(--color-accent, #b45309)",
                        color: "#ffffff",
                      }}
                    >
                      {pendingExportRequestsCount}
                    </span>
                  ) : null}
                </button>
              )}
              <button
                type="button"
                role="tab"
                id="tab-about"
                aria-selected={activeTab === "about"}
                aria-controls="panel-about"
                className={`settings-tab-btn${activeTab === "about" ? " active" : ""}`}
                onClick={() => handleSelectTab("about")}
              >
                About
              </button>
            </nav>
          </aside>

          {/* Right Main Content Column */}
          <div className="settings-tab-content-area">
            {activeTab === "account" && (
              <div id="panel-account" role="tabpanel" aria-labelledby="tab-account" className="settings-tab-panel">
                {/* Profile Centerpiece (Google Account Mobile Inspired - Borderless with Animated Glowing Avatar) */}
        <section className="settings-profile-centerpiece" aria-label="User Profile">
          {/* Centered Avatar with Animated Gradient Glow */}
          <div className="settings-hero-avatar-container">
            {/* Luminous Animated Moving Gradient Glow */}
            <div className="settings-hero-avatar-glow" aria-hidden="true" />

            {/* Crisp Animated Gradient Ring Border */}
            <div className="settings-hero-avatar-ring" aria-hidden="true" />

            <div className="settings-hero-avatar-wrap">
              {activeAvatar ? (
                <img
                  src={activeAvatar}
                  alt={cleanFullName}
                  width={156}
                  height={156}
                  className="settings-hero-avatar-img"
                />
              ) : (
                <div className="settings-hero-avatar-fallback">
                  <span>{initials}</span>
                </div>
              )}
              {photoUploading ? (
                <div className="settings-hero-avatar-loading">
                  <span>Saving…</span>
                </div>
              ) : null}
            </div>
          </div>

          {/* User Identity Header */}
          <div className="settings-hero-info">
            <h1 className="settings-hero-name">{cleanFullName}</h1>
            <p className="settings-hero-username">@{currentUsername}</p>

            <div className="settings-hero-badges">
              <span className="settings-hero-role">
                {actor.roleLabel}
              </span>
              <span className="settings-hero-dot" aria-hidden="true">·</span>
              <span className="settings-hero-email">{currentEmail}</span>
              <span className="settings-hero-dot" aria-hidden="true">·</span>
              <span className="settings-hero-phone">{formatPhoneNumber(currentPhone)}</span>
            </div>
          </div>

          {/* Profile Photo Actions */}
          <div className="settings-hero-actions">
            <label className="secondary-button settings-photo-btn">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={handlePhotoSelect}
                disabled={photoUploading}
              />
              {activeAvatar ? "Change Photo" : "Upload Photo"}
            </label>

            {activeAvatar ? (
              <>
                <button
                  type="button"
                  className="secondary-button settings-photo-btn"
                  onClick={() => setCropSourceUrl(lastRawPhotoUrl || activeAvatar)}
                  disabled={photoUploading}
                >
                  Crop & Move
                </button>
                <button
                  type="button"
                  className="settings-photo-remove-btn"
                  onClick={handleRemovePhoto}
                  disabled={photoUploading}
                  title="Remove photo"
                >
                  Remove
                </button>
              </>
            ) : null}
          </div>

          {photoFeedback ? (
            <div className={`settings-photo-feedback ${photoFeedback.tone}`}>
              {photoFeedback.text}
            </div>
          ) : (
            <p className="settings-photo-hint">
              JPG, PNG, or WebP (max 5MB).
            </p>
          )}
        </section>
                {/* Section 1: Account Details (Change Username) */}
          <section className="records-card settings-card-section" aria-label="Account Details">
            <div className="settings-section-header">
              <h2>Account Details</h2>
              <p>Manage your username.</p>
            </div>

            <form onSubmit={handleUsernameSubmit} className="settings-form-body">
              {usernameFeedback ? (
                <div className={`settings-form-alert ${usernameFeedback.tone}`}>
                  {usernameFeedback.text}
                </div>
              ) : null}

              <div className="settings-field-row-2col">
                <div className="settings-form-field">
                  <label>Current Username</label>
                  <input
                    type="text"
                    disabled
                    value={`@${currentUsername}`}
                    className="settings-input"
                  />
                </div>

                <div className="settings-form-field">
                  <label>New Username</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. shinryu"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="settings-input"
                    minLength={3}
                    maxLength={30}
                  />
                  {newUsername.trim().length > 0 ? (() => {
                    const check = validateUsernameFormat(newUsername);
                    return (
                      <span
                        style={{
                          fontSize: "11.5px",
                          fontWeight: 500,
                          marginTop: "3px",
                          color: check.isValid
                            ? "var(--color-status-success, #0f8a4f)"
                            : "var(--color-danger, #dc2626)",
                        }}
                      >
                        {check.isValid ? "✓ Valid username format" : check.message}
                      </span>
                    );
                  })() : null}
                </div>
              </div>

              <div className="settings-form-field">
                <label>Confirm Current Password</label>
                <input
                  type="password"
                  required
                  placeholder="Enter current password"
                  value={usernamePassword}
                  onChange={(e) => setUsernamePassword(e.target.value)}
                  className="settings-input"
                  minLength={8}
                />
              </div>

              <div className="settings-form-actions">
                <button
                  type="submit"
                  className="primary-action-button"
                  disabled={usernameSubmitting}
                  style={{ minHeight: "42px", padding: "0 22px" }}
                >
                  {usernameSubmitting ? "Updating…" : "Save Username"}
                </button>
              </div>
            </form>
          </section>
                {/* Section 1b: Contact Information (Email & Phone Number) */}
          <section className="records-card settings-card-section" aria-label="Contact Information">
            <div className="settings-section-header">
              <h2>Contact Information</h2>
              <p>Manage your verified email address and primary phone number.</p>
            </div>

            <form onSubmit={handleContactSubmit} className="settings-form-body">
              {contactFeedback ? (
                <div className={`settings-form-alert ${contactFeedback.tone}`}>
                  {contactFeedback.text}
                </div>
              ) : null}

              <div className="settings-field-row-2col">
                <div className="settings-form-field">
                  <label>Email Address</label>
                  <input
                    type="email"
                    required
                    placeholder="e.g. user@routex.local"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="settings-input"
                  />
                  {contactEmail.trim().length > 0 && contactEmail.trim() !== currentEmail ? (() => {
                    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim());
                    return (
                      <span
                        style={{
                          fontSize: "11.5px",
                          fontWeight: 500,
                          marginTop: "3px",
                          color: validEmail
                            ? "var(--color-status-success, #0f8a4f)"
                            : "var(--color-danger, #dc2626)",
                        }}
                      >
                        {validEmail ? "✓ Valid email format" : "Enter a valid email address (e.g. name@domain.com)"}
                      </span>
                    );
                  })() : null}
                </div>

                <div className="settings-form-field">
                  <label>Phone Number</label>
                  <input
                    type="tel"
                    required
                    placeholder="e.g. 09171234567"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    className="settings-input"
                  />
                  {contactPhone.trim().length > 0 && contactPhone.trim() !== currentPhone ? (() => {
                    const digits = contactPhone.replace(/\D/g, "");
                    const validPhone = digits.length >= 10 && digits.length <= 13;
                    return (
                      <span
                        style={{
                          fontSize: "11.5px",
                          fontWeight: 500,
                          marginTop: "3px",
                          color: validPhone
                            ? "var(--color-status-success, #0f8a4f)"
                            : "var(--color-danger, #dc2626)",
                        }}
                      >
                        {validPhone ? "✓ Valid phone number" : "Enter a valid 11-digit mobile number (e.g. 09171234567)"}
                      </span>
                    );
                  })() : null}
                </div>
              </div>

              <div className="settings-form-field">
                <label>Confirm Current Password</label>
                <input
                  type="password"
                  required
                  placeholder="Enter current password"
                  value={contactPassword}
                  onChange={(e) => setContactPassword(e.target.value)}
                  className="settings-input"
                  minLength={8}
                />
              </div>

              <div className="settings-form-actions">
                <button
                  type="submit"
                  className="primary-action-button"
                  disabled={contactSubmitting}
                  style={{ minHeight: "42px", padding: "0 22px" }}
                >
                  {contactSubmitting ? "Updating…" : "Save Contact Info"}
                </button>
              </div>
            </form>
          </section>
              </div>
            )}

            {activeTab === "appearance" && (
              <div id="panel-appearance" role="tabpanel" aria-labelledby="tab-appearance" className="settings-tab-panel">
                          <section className="records-card settings-card-section appearance-card" aria-label="Preferences">
            <div className="settings-section-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px" }}>
              <div>
                <h2>Preferences</h2>
                <p>Customize typography scaling, visual density, animations, and color mode across RouteX.</p>
              </div>
              <button
                type="button"
                className="profile-prefs-reset-btn"
                onClick={handleResetPreferences}
                title="Reset preferences to system defaults"
              >
                Reset to Defaults
              </button>
            </div>

            <div className="settings-form-body appearance-form-body">
              {/* Theme Mode Option */}
              <div className="appearance-section-item">
                <div className="appearance-item-header">
                  <div>
                    <h3 className="appearance-item-title">Color Theme</h3>
                    <p className="appearance-item-subtext">Toggle between daylight contrast and low-glare obsidian dark mode.</p>
                  </div>
                </div>
                <div className="appearance-toggle-box">
                  <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-text-primary)" }}>Dark Mode</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isDark}
                    aria-label="Toggle dark mode"
                    className={`profile-theme-switch${isDark ? " active" : ""}`}
                    onClick={handleToggleTheme}
                  >
                    <span className="profile-theme-knob" />
                  </button>
                </div>
              </div>

              {/* Font Size Scaling */}
              <div className="appearance-section-item">
                <div className="appearance-item-header">
                  <div>
                    <h3 className="appearance-item-title">Font Size Scaling</h3>
                    <p className="appearance-item-subtext">
                      Scales typography proportionally across tables, form inputs, buttons, navigation, and summary cards.
                    </p>
                  </div>
                </div>
                <div className="profile-segmented-control" role="radiogroup" aria-label="Font Size options" style={{ maxWidth: "420px" }}>
                  {(["small", "default", "large"] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={preferences.fontSize === opt}
                      className={`profile-segmented-btn${preferences.fontSize === opt ? " active" : ""}`}
                      onClick={() => handleUpdatePreferences({ fontSize: opt })}
                    >
                      {opt === "small" ? "Small" : opt === "large" ? "Large" : "Default (Medium)"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Layout Compactness */}
              <div className="appearance-section-item">
                <div className="appearance-item-header">
                  <div>
                    <h3 className="appearance-item-title">Layout Density &amp; Compactness</h3>
                    <p className="appearance-item-subtext">
                      Adjusts whitespace, table row heights, form padding, and grid gaps to maximize visible data on screen.
                    </p>
                  </div>
                </div>
                <div className="profile-segmented-control" role="radiogroup" aria-label="Compactness options" style={{ maxWidth: "340px" }}>
                  {(["comfortable", "compact"] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={preferences.compactness === opt}
                      className={`profile-segmented-btn${preferences.compactness === opt ? " active" : ""}`}
                      onClick={() => handleUpdatePreferences({ compactness: opt })}
                    >
                      {opt === "comfortable" ? "Comfortable (Generous)" : "Compact"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dashboard Layout */}
              <div className="appearance-section-item">
                <div className="appearance-item-header">
                  <div>
                    <h3 className="appearance-item-title">Dashboard Layout</h3>
                    <p className="appearance-item-subtext">
                      Choose between the expanded four-card dashboard and the classic two-column overview.
                    </p>
                  </div>
                </div>
                <div className="profile-segmented-control" role="radiogroup" aria-label="Dashboard Layout options" style={{ maxWidth: "340px" }}>
                  {(["expanded", "classic"] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={preferences.dashboardLayout === opt}
                      className={`profile-segmented-btn${preferences.dashboardLayout === opt ? " active" : ""}`}
                      onClick={() => handleUpdatePreferences({ dashboardLayout: opt })}
                    >
                      {opt === "expanded" ? "Expanded" : "Classic"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Reduce Motion */}
              <div className="appearance-section-item">
                <div className="appearance-item-header">
                  <div>
                    <h3 className="appearance-item-title">Reduce Motion</h3>
                    <p className="appearance-item-subtext">
                      Disables non-essential view transitions, drawer slides, dropdown animations, and animated spinners.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={preferences.reduceMotion}
                    aria-label={preferences.reduceMotion ? "Disable reduced motion" : "Enable reduced motion"}
                    className={`profile-theme-switch${preferences.reduceMotion ? " active" : ""}`}
                    onClick={() => handleUpdatePreferences({ reduceMotion: !preferences.reduceMotion })}
                  >
                    <span className="profile-theme-knob" />
                  </button>
                </div>
              </div>
            </div>
          </section>
              </div>
            )}

            {activeTab === "security" && (
              <div id="panel-security" role="tabpanel" aria-labelledby="tab-security" className="settings-tab-panel">
                {/* Section 2: Sign-in & Security (Change Password) */}
          <section className="records-card settings-card-section" aria-label="Sign-in & Security">
            <div className="settings-section-header">
              <h2>Sign-in &amp; Security</h2>
              <p>Update your password.</p>
            </div>

            <form onSubmit={handlePasswordSubmit} className="settings-form-body">
              {passwordFeedback ? (
                <div className={`settings-form-alert ${passwordFeedback.tone}`}>
                  {passwordFeedback.text}
                </div>
              ) : null}

              <div className="settings-form-field">
                <label>Current Password</label>
                <input
                  type="password"
                  required
                  placeholder="Enter current password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="settings-input"
                  minLength={8}
                />
              </div>

              <div className="settings-field-row-2col">
                <div className="settings-form-field">
                  <label>New Password</label>
                  <input
                    type="password"
                    required
                    placeholder="Enter new password (min. 8 characters)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="settings-input"
                    minLength={8}
                    maxLength={128}
                  />
                </div>

                <div className="settings-form-field">
                  <label>Confirm New Password</label>
                  <input
                    type="password"
                    required
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="settings-input"
                    minLength={8}
                    maxLength={128}
                  />
                  {confirmPassword.length > 0 ? (
                    <span
                      style={{
                        fontSize: "11.5px",
                        fontWeight: 500,
                        marginTop: "3px",
                        color:
                          newPassword === confirmPassword
                            ? "var(--color-status-success, #0f8a4f)"
                            : "var(--color-danger, #dc2626)",
                      }}
                    >
                      {newPassword === confirmPassword ? "✓ Passwords match" : "Passwords do not match"}
                    </span>
                  ) : null}
                </div>
              </div>

              <PasswordCriteriaList password={newPassword} />

              <div className="settings-form-actions">
                <button
                  type="submit"
                  className="primary-action-button"
                  disabled={passwordSubmitting}
                  style={{ minHeight: "42px", padding: "0 22px" }}
                >
                  {passwordSubmitting ? "Updating…" : "Update Password"}
                </button>
              </div>
            </form>
          </section>
                {/* Section 3: Recovery & Verification (Security Question) */}
          <section className="records-card settings-card-section" aria-label="Recovery & Verification">
            <div className="settings-section-header">
              <h2>Recovery &amp; Verification</h2>
              <p>Used to verify identity during password recovery.</p>
            </div>

            <form onSubmit={handleSecurityQuestionSubmit} className="settings-form-body">
              {securityFeedback ? (
                <div className={`settings-form-alert ${securityFeedback.tone}`}>
                  {securityFeedback.text}
                </div>
              ) : null}

              <div className="settings-form-field">
                <label>Active Security Question</label>
                <div style={{ fontSize: "13px", fontWeight: 600, padding: "10px 14px", borderRadius: "10px", background: "var(--color-accent-soft)", color: "var(--color-accent-deep)" }}>
                  {currentQuestion}
                </div>
              </div>

              <div className="settings-form-field">
                <label>Choose New Question</label>
                <RoundedSelect
                  value={isCustomQuestion ? "custom" : selectedQuestion}
                  options={SECURITY_QUESTION_OPTIONS}
                  onChange={(val) => {
                    if (val === "custom") {
                      setIsCustomQuestion(true);
                    } else {
                      setIsCustomQuestion(false);
                      setSelectedQuestion(val);
                    }
                  }}
                  ariaLabel="Choose New Question"
                  className="is-form-select"
                />

                {isCustomQuestion ? (
                  <input
                    type="text"
                    required
                    placeholder="Enter your custom security question"
                    value={customQuestionText}
                    onChange={(e) => setCustomQuestionText(e.target.value)}
                    className="settings-input"
                    style={{ marginTop: "8px" }}
                  />
                ) : null}
              </div>

              <div className="settings-field-row-2col">
                <div className="settings-form-field">
                  <label>Security Answer</label>
                  <input
                    type="password"
                    required
                    placeholder="Enter secret answer (min. 2 characters)"
                    value={securityAnswer}
                    onChange={(e) => setSecurityAnswer(e.target.value)}
                    className="settings-input"
                  />
                  {securityAnswer.length > 0 ? (
                    <span
                      style={{
                        fontSize: "11.5px",
                        fontWeight: 500,
                        marginTop: "3px",
                        color:
                          securityAnswer.trim().length >= 2
                            ? "var(--color-status-success, #0f8a4f)"
                            : "var(--color-danger, #dc2626)",
                      }}
                    >
                      {securityAnswer.trim().length >= 2
                        ? "✓ At least 2 characters"
                        : "Answer must be at least 2 characters"}
                    </span>
                  ) : null}
                </div>

                <div className="settings-form-field">
                  <label>Confirm Security Answer</label>
                  <input
                    type="password"
                    required
                    placeholder="Confirm secret answer"
                    value={confirmSecurityAnswer}
                    onChange={(e) => setConfirmSecurityAnswer(e.target.value)}
                    className="settings-input"
                  />
                  {confirmSecurityAnswer.length > 0 ? (
                    <span
                      style={{
                        fontSize: "11.5px",
                        fontWeight: 500,
                        marginTop: "3px",
                        color:
                          securityAnswer.trim().length >= 2 &&
                          normalizeSecurityAnswer(securityAnswer) ===
                            normalizeSecurityAnswer(confirmSecurityAnswer)
                            ? "var(--color-status-success, #0f8a4f)"
                            : "var(--color-danger, #dc2626)",
                      }}
                    >
                      {securityAnswer.trim().length >= 2 &&
                      normalizeSecurityAnswer(securityAnswer) ===
                        normalizeSecurityAnswer(confirmSecurityAnswer)
                        ? "✓ Answers match"
                        : "Answers do not match"}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="settings-form-field">
                <label>Confirm Current Password</label>
                <input
                  type="password"
                  required
                  placeholder="Enter current password"
                  value={securityPassword}
                  onChange={(e) => setSecurityPassword(e.target.value)}
                  className="settings-input"
                  minLength={8}
                />
              </div>

              <div className="settings-form-actions">
                <button
                  type="submit"
                  className="primary-action-button"
                  disabled={securitySubmitting}
                  style={{ minHeight: "42px", padding: "0 22px" }}
                >
                  {securitySubmitting ? "Saving…" : "Save Security Question"}
                </button>
              </div>
            </form>
          </section>

          {/* Section 4: Emergency Backup Key */}
          <section className="records-card settings-card-section" aria-label="Emergency Backup Key">
            <div className="settings-section-header">
              <h2>Emergency Backup Key</h2>
              <p>Generate a single-use emergency backup key for offline account recovery.</p>
            </div>

            <form onSubmit={handleGenerateBackupKey} className="settings-form-body" noValidate>
              <p style={{ margin: 0, fontSize: "13px", lineHeight: "1.6", color: "var(--color-text-secondary, var(--color-text-muted))" }}>
                Emergency backup keys allow you to recover account access if you forget your password or cannot answer your security question.
                Each key is strictly <strong>single-use</strong>. Generating a new key invalidates any prior key immediately.
                Plaintext backup keys are never stored on RouteX servers (Argon2id cryptographic hash only).
              </p>

              {backupKeyStatus ? <BackupKeyStatusIndicator status={backupKeyStatus} /> : null}

              {backupKeyFeedback ? (
                <div className={`settings-form-alert ${backupKeyFeedback.tone}`}>
                  {backupKeyFeedback.text}
                </div>
              ) : null}

              {generatedBackupKey && (
                <div
                  style={{
                    padding: "16px",
                    borderRadius: "10px",
                    border: "1px dashed var(--color-accent-deep, #c2410c)",
                    backgroundColor: "var(--color-surface-subtle, rgba(245, 158, 11, 0.05))",
                  }}
                >
                  <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", color: "var(--color-accent-deep, #c2410c)", marginBottom: "4px" }}>
                    Your New Single-Use Emergency Backup Key:
                  </div>
                  <div
                    style={{
                      fontFamily: "monospace",
                      fontSize: "20px",
                      fontWeight: 700,
                      letterSpacing: "1.5px",
                      padding: "10px 0",
                      color: "var(--color-text-primary)",
                      userSelect: "all",
                    }}
                  >
                    {generatedBackupKey}
                  </div>
                  <p
                    style={{
                      margin: "4px 0 14px",
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ flexShrink: 0 }}
                      aria-hidden="true"
                    >
                      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                      <line x1="12" y1="9" x2="12" y2="13" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                    <span>Save this key in a secure location (e.g. password manager, safe). It will never be displayed again.</span>
                  </p>
                  <div style={{ display: "flex", gap: "10px" }}>
                    <button
                      type="button"
                      className="secondary-button"
                      style={{ padding: "6px 14px", fontSize: "12px", fontWeight: 600 }}
                      onClick={() => {
                        navigator.clipboard.writeText(generatedBackupKey);
                        toast.success("Emergency backup key copied to clipboard!");
                      }}
                    >
                      Copy Key
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      style={{ padding: "6px 14px", fontSize: "12px", fontWeight: 600 }}
                      onClick={() => {
                        const content = `ROUTEX EMERGENCY BACKUP KEY\nAccount: ${actor.username}\nKey: ${generatedBackupKey}\nGenerated: ${new Date().toISOString()}\n\nNote: This is a single-use emergency backup key. Store offline in a secure location.`;
                        const blob = new Blob([content], { type: "text/plain" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `routex-backup-key-${actor.username}.txt`;
                        a.click();
                        URL.revokeObjectURL(url);
                        toast.success("Backup key downloaded!");
                      }}
                    >
                      Download .txt
                    </button>
                  </div>
                </div>
              )}

              <div className="settings-form-field">
                <label htmlFor="input-backupkey-password">
                  Current Password (Identity Verification)
                </label>
                <input
                  id="input-backupkey-password"
                  type="password"
                  required
                  placeholder="Enter current password to generate key"
                  value={backupKeyPassword}
                  onChange={(e) => setBackupKeyPassword(e.target.value)}
                  className="settings-input"
                  minLength={8}
                />
              </div>

              <div className="settings-form-actions">
                <button
                  type="submit"
                  className="primary-action-button"
                  disabled={backupKeySubmitting}
                  style={{ minHeight: "42px", padding: "0 22px" }}
                >
                  {backupKeySubmitting ? "Generating…" : hasExistingBackupKey ? "Regenerate Backup Key" : "Generate Emergency Backup Key"}
                </button>
              </div>
            </form>
          </section>

          {actor.isSuperadmin && (
            <section className="records-card settings-card-section" aria-label="Database Backup">
              <div className="settings-section-header">
                <div className="settings-section-header-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <ellipse cx="12" cy="5" rx="9" ry="3" />
                    <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                    <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" />
                  </svg>
                </div>
                <div>
                  <h2>Database Backup</h2>
                  <p>RouteX has no automatic backups. Download a full backup at least once a month and after any large import or correction, and keep it offline.</p>
                </div>
              </div>

              <div className="settings-form-body" style={{ display: "grid", gap: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", padding: "12px 14px", borderRadius: "10px", border: "1px solid var(--line)" }}>
                  <div>
                    <strong style={{ display: "block", fontSize: "13.5px" }}>Download Full Backup</strong>
                    <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                      Every record, user account, and role, including password hashes. Keep the file private. Uploaded files are copied separately by the backup script.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ minHeight: "36px", padding: "0 14px" }}
                    disabled={databaseBackupDownloading}
                    onClick={() => void handleDownloadDatabaseBackup()}
                  >
                    {databaseBackupDownloading ? "Preparing…" : "Download Backup"}
                  </button>
                </div>
              </div>
            </section>
          )}

          {actor.isSuperadmin && (
            <section
              className="records-card settings-card-section"
              aria-label="Superadmin Data Management"
              style={{ borderColor: "rgba(220, 38, 38, 0.25)" }}
            >
              <div className="settings-section-header">
                <div className="settings-section-header-icon" aria-hidden="true" style={{ color: "var(--color-danger, #dc2626)" }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <line x1="10" y1="11" x2="10" y2="17" />
                    <line x1="14" y1="11" x2="14" y2="17" />
                  </svg>
                </div>
                <div>
                  <h2 style={{ color: "var(--color-danger, #dc2626)" }}>Superadmin Data Management</h2>
                  <p>Permanently clear operational deliveries, finance transactions, or all workspace data.</p>
                </div>
              </div>

              <div className="settings-form-body" style={{ display: "grid", gap: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", padding: "12px 14px", borderRadius: "10px", border: "1px solid var(--line)" }}>
                  <div>
                    <strong style={{ display: "block", fontSize: "13.5px" }}>Clear All Deliveries</strong>
                    <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                      Removes all delivery trips, drop-offs, and POD records.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ color: "var(--color-danger, #dc2626)", borderColor: "rgba(220, 38, 38, 0.3)", minHeight: "36px", padding: "0 14px" }}
                    onClick={() => {
                      setClearConfirmInput("");
                      setClearReasonInput("");
                      setClearScopeModal("deliveries");
                    }}
                  >
                    Clear All Deliveries
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", padding: "12px 14px", borderRadius: "10px", border: "1px solid var(--line)" }}>
                  <div>
                    <strong style={{ display: "block", fontSize: "13.5px" }}>Clear All Transactions</strong>
                    <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                      Removes all Company Finance revenue and operating expense records.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ color: "var(--color-danger, #dc2626)", borderColor: "rgba(220, 38, 38, 0.3)", minHeight: "36px", padding: "0 14px" }}
                    onClick={() => {
                      setClearConfirmInput("");
                      setClearReasonInput("");
                      setClearScopeModal("transactions");
                    }}
                  >
                    Clear All Transactions
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", padding: "12px 14px", borderRadius: "10px", border: "1px solid rgba(220, 38, 38, 0.35)", background: "rgba(220, 38, 38, 0.04)" }}>
                  <div>
                    <strong style={{ display: "block", fontSize: "13.5px", color: "var(--color-danger, #dc2626)" }}>Clear All Data</strong>
                    <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                      Wipes both all deliveries and all finance transactions (preserves user accounts, trucks, and settings).
                    </span>
                  </div>
                  <button
                    type="button"
                    className="primary-action-button"
                    style={{ background: "var(--color-danger, #dc2626)", borderColor: "var(--color-danger, #dc2626)", minHeight: "36px", padding: "0 16px" }}
                    onClick={() => {
                      setClearConfirmInput("");
                      setClearReasonInput("");
                      setClearScopeModal("all");
                    }}
                  >
                    Clear All Data
                  </button>
                </div>
              </div>
            </section>
          )}
              </div>
            )}

            {activeTab === "export" && canAccessDataExportTab(actor) && (
              <div id="panel-export" role="tabpanel" aria-labelledby="tab-export" className="settings-tab-panel">
                <ReportsDataExportTab
                  actor={actor}
                  allDeliveries={allDeliveries}
                  allCompanyExpenses={companyExpenses}
                  dateFrom={range.startDate ? toDateKey(range.startDate) : null}
                  dateTo={range.endDate ? toDateKey(range.endDate) : null}
                  periodLabel={formatDateRange(range)}
                  dateRangePicker={<GlobalDateRangePicker />}
                />
              </div>
            )}

            {activeTab === "about" && (
              <div id="panel-about" role="tabpanel" aria-labelledby="tab-about" className="settings-tab-panel">
                <article className="settings-about-content">
                  <div className="settings-about-inner">
                    <img
                      src={isDark ? "/images/routex-logo-dark.png" : "/images/routex-logo-light.png"}
                      alt="RouteX"
                      className="settings-about-logo"
                    />

                    <div className="settings-about-copy">
                      <h2>About RouteX</h2>
                      {ABOUT_ROUTEX_PARAGRAPHS.map((paragraph, index) => (
                        <p key={index}>{paragraph}</p>
                      ))}
                    </div>

                    <div className="settings-about-details">
                      {ABOUT_SYSTEM_INFO.map((item) => (
                        <div key={item.label}>
                          <span>{item.label}</span>
                          <strong>{item.value}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                </article>
              </div>
            )}
          </div>
        </div>
      </div>

      <ProfilePhotoCropperModal
        imageSrc={cropSourceUrl}
        saving={photoUploading}
        onCancel={() => setCropSourceUrl(null)}
        onConfirm={handleSaveCroppedPhoto}
      />

      {clearScopeModal && typeof document !== "undefined" && createPortal(
        <div className="routex-dialog-layer" role="dialog" aria-modal="true" aria-labelledby="clear-data-modal-title" style={{ zIndex: 1000 }}>
          <div className="routex-dialog-backdrop" onClick={() => !clearSubmitting && setClearScopeModal(null)} />
          <div className="routex-dialog" style={{ maxWidth: "480px" }}>
            <header className="routex-dialog-header" style={{ flexShrink: 0 }}>
              <div>
                <h2 id="clear-data-modal-title" style={{ fontSize: "17px", color: "var(--color-danger, #dc2626)" }}>
                  {clearScopeModal === "all"
                    ? "Confirm Clear All Data"
                    : clearScopeModal === "deliveries"
                      ? "Confirm Clear All Deliveries"
                      : "Confirm Clear All Transactions"}
                </h2>
                <p style={{ margin: "2px 0 0", fontSize: "11px" }}>Irreversible Superadmin action · Audited &amp; logged</p>
              </div>
              <button
                type="button"
                className="routex-dialog-close"
                disabled={clearSubmitting}
                onClick={() => setClearScopeModal(null)}
                aria-label="Close dialog"
                title="Close"
              >
                ×
              </button>
            </header>
            <form onSubmit={handleConfirmClearData} style={{ display: "contents" }}>
              <div className="routex-dialog-body" style={{ padding: "18px 22px", display: "flex", flexDirection: "column", gap: "14px" }}>
                <div className="delete-delivery-warning">
                  <strong>Warning:</strong> This will permanently delete{" "}
                  <strong>
                    {clearScopeModal === "all"
                      ? "all delivery records and all finance transactions"
                      : clearScopeModal === "deliveries"
                        ? "all delivery records, drop-offs, and PODs"
                        : "all finance revenue and expense transactions"}
                  </strong>
                  . This action cannot be undone—export a backup first if you need to view this data later in the Archive Machine.
                </div>
                <div className="settings-form-field">
                  <label htmlFor="clear-reason-input">Reason (Optional)</label>
                  <input
                    id="clear-reason-input"
                    type="text"
                    className="settings-input"
                    placeholder="e.g. Resetting staging records before production launch"
                    value={clearReasonInput}
                    onChange={(e) => setClearReasonInput(e.target.value)}
                  />
                </div>
                <div className="settings-form-field">
                  <label htmlFor="clear-confirm-input">
                    Type <strong>CLEAR</strong> to confirm permanent deletion
                  </label>
                  <input
                    id="clear-confirm-input"
                    type="text"
                    required
                    autoFocus
                    className="settings-input"
                    placeholder="CLEAR"
                    value={clearConfirmInput}
                    onChange={(e) => setClearConfirmInput(e.target.value)}
                  />
                </div>
              </div>
              <footer className="routex-dialog-footer" style={{ flexShrink: 0, display: "flex", justifyContent: "flex-end", gap: "10px" }}>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={clearSubmitting}
                  onClick={() => setClearScopeModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="danger-confirm-button"
                  disabled={clearSubmitting || clearConfirmInput.trim().toUpperCase() !== "CLEAR"}
                >
                  {clearSubmitting ? "Clearing…" : "Permanently Clear"}
                </button>
              </footer>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function formatBackupKeyDate(value: string | null): string {
  if (!value) return "an unknown date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "an unknown date";
  return date.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function BackupKeyStatusIndicator({ status }: { status: BackupKeyStatus }) {
  const state = getBackupKeyState(status);
  const view = {
    active_unused: {
      tone: "active",
      label: "Active · Not used",
      detail: `Generated ${formatBackupKeyDate(status.generatedAt)}. This key has not been used yet.`,
    },
    active_after_use: {
      tone: "active",
      label: "Active · Not used",
      detail: `Generated ${formatBackupKeyDate(status.generatedAt)}. Your previous key was used on ${formatBackupKeyDate(status.usedAt)}.`,
    },
    used: {
      tone: "used",
      label: "Used",
      detail: `Your backup key was used on ${formatBackupKeyDate(status.usedAt)} and no longer works. Generate a new one.`,
    },
    not_set_up: {
      tone: "none",
      label: "Not set up",
      detail: "You do not have an emergency backup key yet.",
    },
  }[state];

  return (
    <div className={`backup-key-status backup-key-status-${view.tone}`} role="status" data-state={state}>
      <span className="backup-key-status-badge">{view.label}</span>
      <span className="backup-key-status-detail">{view.detail}</span>
    </div>
  );
}
