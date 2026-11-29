"use client";

import { AccountControl } from "@/components/account-control";
import { ArchiveMachineBanner } from "@/components/archive-machine-banner";
import { GlobalDateRangePicker } from "@/components/global-date-range-picker";
import { RoleSwitcher } from "@/components/role-switcher";

export function OperationalTopbar({
  contextLabel: _contextLabel,
  showDateFilter = false,
}: {
  contextLabel?: string;
  showDateFilter?: boolean;
}) {
  return (
    <>
      <header className="topbar no-print">
        <div className="topbar-primary">
          {showDateFilter ? (
            <div className="topbar-filter-slot">
              <GlobalDateRangePicker />
            </div>
          ) : null}
        </div>
        <div className="topbar-actions">
          <RoleSwitcher />
          <AccountControl />
        </div>
      </header>
      <ArchiveMachineBanner />
    </>
  );
}
