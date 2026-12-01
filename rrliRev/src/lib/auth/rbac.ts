/**
 * RouteX Role-Based Access Control (RBAC) Model
 *
 * Revised Scope: Delivery Operations & Truck Profitability
 * Three Access Levels:
 *   1. "admin"      -> Full system & user account management access
 *   2. "operations" -> Delivery, multi-store drop-off, Excel import, POD & profitability access
 *   3. "view_only"  -> Read-only operational & reporting access (Finance, HR, Secretary, Customer Representative)
 */

export const USER_ROLES = [
  "admin",
  "operations",
  "finance",
  "hr",
  "secretary",
  "customer_representative",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const ACCESS_LEVELS = ["admin", "operations", "view_only"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const PERMISSIONS = [
  "dashboard:view",
  "deliveries:view",
  "deliveries:create",
  "deliveries:edit",
  "deliveries:delete",
  "deliveries:complete",
  "dropoffs:manage",
  "imports:upload",
  "imports:review_confirm",
  "pod:view",
  "profitability:view",
  "profitability:manage",
  "profitability:delete",
  "reports:view",
  "reports:export",
  "reports:manage_templates",
  "finance:view",
  "finance:manage",
  "finance:delete",
  "users:view",
  "users:manage",
  "users:delete",
  "settings:view",
  "settings:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type RoleMetadata = {
  role: UserRole;
  label: string;
  accessLevel: AccessLevel;
  accessLevelLabel: string;
  badgeTone: "success" | "warning" | "neutral";
  summary: string;
};

const VIEW_ONLY_PERMISSIONS: readonly Permission[] = [
  "dashboard:view",
  "deliveries:view",
  "pod:view",
  "profitability:view",
  "finance:view",
  "reports:view",
  "settings:view",
] as const;

/**
 * Finance Permissions:
 * Under the clarified RBAC model, Finance can ONLY edit whatever is on the Finance page (`finance:manage`).
 * In all other operational and administrative modules, Finance remains strictly view-only.
 */
const FINANCE_PERMISSIONS: readonly Permission[] = [
  ...VIEW_ONLY_PERMISSIONS,
  "finance:manage",
  "reports:export",
] as const;

/**
 * Operations Permissions:
 * Daily logistics dispatch & execution (deliveries, drop-offs, Excel imports, POD attachments, trucks).
 * Operations CANNOT edit the Finance page (`finance:manage` is excluded).
 */
const OPERATIONS_PERMISSIONS: readonly Permission[] = [
  ...VIEW_ONLY_PERMISSIONS,
  "deliveries:create",
  "deliveries:edit",
  "deliveries:delete",
  "deliveries:complete",
  "dropoffs:manage",
  "imports:upload",
  "imports:review_confirm",
  "profitability:manage",
  "profitability:delete",
  "reports:export",
] as const;

/**
 * Admin Permissions:
 * The Admin can do EVERYTHING across all operational, financial, and administrative modules.
 */
const ADMIN_PERMISSIONS: readonly Permission[] = [
  ...OPERATIONS_PERMISSIONS,
  "finance:manage",
  "finance:delete",
  "reports:manage_templates",
  "users:view",
  "users:manage",
  "users:delete",
  "settings:manage",
] as const;

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  admin: ADMIN_PERMISSIONS,
  operations: OPERATIONS_PERMISSIONS,
  finance: FINANCE_PERMISSIONS,
  hr: VIEW_ONLY_PERMISSIONS,
  secretary: VIEW_ONLY_PERMISSIONS,
  customer_representative: VIEW_ONLY_PERMISSIONS,
};

export const ROLE_METADATA: Readonly<Record<UserRole, RoleMetadata>> = {
  admin: {
    role: "admin",
    label: "Admin",
    accessLevel: "admin",
    accessLevelLabel: "Full Access",
    badgeTone: "success",
    summary:
      "Full system access (can do EVERYTHING): manage user accounts and roles, import and review Excel trip reports, manage deliveries without 2-day limitation, multi-store drop-offs, PODs, truck performance, company expenses, and audited record deletions.",
  },
  operations: {
    role: "operations",
    label: "Operations",
    accessLevel: "operations",
    accessLevelLabel: "Operations Write Access",
    badgeTone: "success",
    summary:
      "Create and manage deliveries (subject to 2-day submission window), manage multi-store drop-offs, import and review Excel trip reports, manage POD files, and register fleet trucks. Finance page and administrative features are view-only / restricted.",
  },
  finance: {
    role: "finance",
    label: "Finance",
    accessLevel: "view_only",
    accessLevelLabel: "Finance (Page Edit Only)",
    badgeTone: "neutral",
    summary:
      "Financial management: can ONLY edit whatever is on the Finance page (company expenses). All other modules (deliveries, drop-offs, trucks, drivers, POD documents, user management) are strictly view-only.",
  },
  hr: {
    role: "hr",
    label: "HR",
    accessLevel: "view_only",
    accessLevelLabel: "View-Only Access",
    badgeTone: "neutral",
    summary:
      "View-only access to delivery trip records, driver/helper trip allowances and daily rates, and operational summaries.",
  },
  secretary: {
    role: "secretary",
    label: "Secretary",
    accessLevel: "view_only",
    accessLevelLabel: "View-Only Access",
    badgeTone: "neutral",
    summary:
      "View-only access to delivery records, POD document completeness, truck performance summaries, and operational reports.",
  },
  customer_representative: {
    role: "customer_representative",
    label: "Customer Representative",
    accessLevel: "view_only",
    accessLevelLabel: "View-Only Access",
    badgeTone: "neutral",
    summary:
      "View-only access to client delivery records, store drop-offs, waybill statuses, POD verification, and delivery reports.",
  },
};

export function isValidUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

export function getAccessLevelForRole(role: UserRole): AccessLevel {
  return ROLE_METADATA[role].accessLevel;
}

export function getRoleMetadata(role: UserRole): RoleMetadata {
  return ROLE_METADATA[role];
}

export function getPermissionsForRole(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export type PermissionCheckSubject =
  | UserRole
  | {
      role: UserRole;
      roles?: readonly string[];
      permissions?: readonly Permission[];
      isSuperadmin?: boolean;
    };

export function subjectHasPermission(
  subject: PermissionCheckSubject,
  permission: Permission,
): boolean {
  if (typeof subject === "string") {
    return ROLE_PERMISSIONS[subject].includes(permission);
  }
  if (subject.isSuperadmin) {
    return true;
  }
  if (Array.isArray(subject.permissions)) {
    return subject.permissions.includes(permission);
  }
  if (Array.isArray(subject.roles) && subject.roles.length > 0) {
    return subject.roles.some(
      (r) => isValidUserRole(r) && ROLE_PERMISSIONS[r].includes(permission),
    );
  }
  return ROLE_PERMISSIONS[subject.role].includes(permission);
}

export function subjectIsAdminOrSuperadmin(subject: PermissionCheckSubject): boolean {
  if (typeof subject === "string") {
    return subject === "admin";
  }
  return (
    Boolean(subject.isSuperadmin) ||
    subject.role === "admin" ||
    Boolean(subject.roles?.includes("admin"))
  );
}

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canMutateDeliveryRecords(subject: PermissionCheckSubject): boolean {
  return (
    subjectHasPermission(subject, "deliveries:create") &&
    subjectHasPermission(subject, "deliveries:edit")
  );
}

export function canImportAndReviewExcel(subject: PermissionCheckSubject): boolean {
  return (
    subjectHasPermission(subject, "imports:upload") &&
    subjectHasPermission(subject, "imports:review_confirm")
  );
}

export function canManageDocuments(subject: PermissionCheckSubject): boolean {
  return canMutateDeliveryRecords(subject);
}

/**
 * @deprecated Verification workflow removed. Retained as permission check alias for document write access.
 */
export function canVerifyPodDocuments(subject: PermissionCheckSubject): boolean {
  return canManageDocuments(subject);
}

export function canManageUsers(subject: PermissionCheckSubject): boolean {
  return subjectHasPermission(subject, "users:manage");
}

export function canManageTrucks(subject: PermissionCheckSubject): boolean {
  return subjectHasPermission(subject, "profitability:manage");
}

export function canManageDrivers(subject: PermissionCheckSubject): boolean {
  return canMutateDeliveryRecords(subject);
}

export function canManageReportTemplates(subject: PermissionCheckSubject): boolean {
  return subjectHasPermission(subject, "reports:manage_templates");
}

export function canExportReports(subject: PermissionCheckSubject): boolean {
  return subjectHasPermission(subject, "reports:export");
}

export function canManageCompanyExpenses(subject: PermissionCheckSubject): boolean {
  return subjectHasPermission(subject, "finance:manage");
}

export function canDeleteCompanyExpenses(subject: PermissionCheckSubject): boolean {
  return subjectHasPermission(subject, "finance:delete");
}

export type NavigationSection = "primary" | "management";

export type NavigationItem = {
  readonly label: string;
  readonly href: string;
  readonly symbol: string;
  readonly section: NavigationSection;
  readonly requiredPermission: Permission;
};

export const WORKSPACE_NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    symbol: "\u2302",
    section: "primary",
    requiredPermission: "dashboard:view",
  },
  {
    label: "Deliveries",
    href: "/deliveries",
    symbol: "\u25a4",
    section: "primary",
    requiredPermission: "deliveries:view",
  },
  {
    label: "Trucks",
    href: "/truck-profitability",
    symbol: "\u25b1",
    section: "primary",
    requiredPermission: "profitability:view",
  },
  {
    label: "Finance",
    href: "/finance",
    symbol: "\u25c8",
    section: "primary",
    requiredPermission: "finance:view",
  },
  {
    label: "Reports",
    href: "/reports",
    symbol: "\u25a5",
    section: "primary",
    requiredPermission: "reports:view",
  },
  {
    label: "User Management",
    href: "/user-management",
    symbol: "\u25ce",
    section: "management",
    requiredPermission: "users:view",
  },
] as const;

export function getAuthorizedNavigationForRole(
  role: UserRole,
  isSuperadmin = false,
  effectivePermissions?: readonly Permission[],
): {
  primary: readonly NavigationItem[];
  management: readonly NavigationItem[];
} {
  const allowed = isSuperadmin
    ? [...WORKSPACE_NAVIGATION_ITEMS]
    : Array.isArray(effectivePermissions)
      ? WORKSPACE_NAVIGATION_ITEMS.filter((item) =>
          effectivePermissions.includes(item.requiredPermission),
        )
      : WORKSPACE_NAVIGATION_ITEMS.filter((item) =>
          hasPermission(role, item.requiredPermission),
        );

  return {
    primary: allowed.filter((item) => item.section === "primary"),
    management: allowed.filter((item) => item.section === "management"),
  };
}

