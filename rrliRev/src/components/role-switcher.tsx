"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useAuthenticatedActor } from "@/components/auth-context";
import { getRoleMetadata, USER_ROLES, type UserRole } from "@/lib/auth/rbac";

export function RoleSwitcher() {
  const actor = useAuthenticatedActor();
  const [isOpen, setIsOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  if (!actor.canSwitchRole) {
    return null;
  }

  const isPreviewActive = Boolean(actor.rolePreview?.active);
  const activePreviewRole = actor.rolePreview?.previewRole ?? null;
  const actualRoleLabel = actor.rolePreview?.actualRoleLabel ?? actor.roleLabel;

  async function selectRole(role: UserRole | null) {
    if (isSwitching) return;
    if (role === null && !isPreviewActive) {
      setIsOpen(false);
      return;
    }
    if (role !== null && isPreviewActive && activePreviewRole === role) {
      setIsOpen(false);
      return;
    }

    setIsSwitching(true);
    try {
      const response = await fetch("/api/auth/role-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (response.ok) {
        setIsOpen(false);
        window.location.reload();
      }
    } finally {
      setIsSwitching(false);
    }
  }

  return (
    <div className="role-switcher" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`role-switcher-trigger${isPreviewActive ? " is-previewing" : ""}`}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-controls={menuId}
        disabled={isSwitching}
        title={
          isPreviewActive
            ? `Previewing ${actor.roleLabel} (actual: ${actualRoleLabel})`
            : "Switch role view"
        }
      >
        <span className="role-switcher-dot" aria-hidden="true" />
        <span className="role-switcher-text">
          {isPreviewActive ? `Viewing: ${actor.roleLabel}` : `Role: ${actor.roleLabel}`}
        </span>
        <svg
          className={`role-switcher-chevron${isOpen ? " is-open" : ""}`}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {isOpen ? (
        <div
          id={menuId}
          className="role-switcher-menu"
          role="menu"
          aria-label="Role switcher"
        >
          <div className="role-switcher-header">
            <span className="role-switcher-header-title">Switch Role View</span>
            {isPreviewActive ? (
              <button
                type="button"
                className="role-switcher-reset"
                onClick={() => selectRole(null)}
                disabled={isSwitching}
              >
                Reset
              </button>
            ) : null}
          </div>

          <button
            type="button"
            role="menuitemradio"
            aria-checked={!isPreviewActive}
            className={`role-switcher-item${!isPreviewActive ? " is-active" : ""}`}
            onClick={() => selectRole(null)}
            disabled={isSwitching}
          >
            <span className="role-switcher-item-main">
              <span className="role-switcher-item-label">{actualRoleLabel} (Actual)</span>
              <span className="role-switcher-item-sub">Your real account permissions</span>
            </span>
            {!isPreviewActive ? (
              <span className="role-switcher-check" aria-hidden="true">✓</span>
            ) : null}
          </button>

          <div className="role-switcher-divider" />

          {USER_ROLES.map((role) => {
            const meta = getRoleMetadata(role);
            const selected = isPreviewActive && activePreviewRole === role;
            return (
              <button
                key={role}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`role-switcher-item${selected ? " is-active" : ""}`}
                onClick={() => selectRole(role)}
                disabled={isSwitching}
              >
                <span className="role-switcher-item-main">
                  <span className="role-switcher-item-label">{meta.label}</span>
                  <span className="role-switcher-item-sub">{meta.accessLevelLabel}</span>
                </span>
                {selected ? (
                  <span className="role-switcher-check" aria-hidden="true">✓</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
