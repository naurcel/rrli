"use client";

import { SUPERADMIN_EXCLUSIVE_AUTHORITIES } from "../permission-ui-model";

/**
 * Read-only list of what only the Superadmin can do. Displayed on the Superadmin's
 * permissions view; these switches are informational and always on.
 */
export function SuperadminAuthoritySection() {
  return (
    <section className="discord-category-card" aria-labelledby="cat-superadmin-authority">
      <div className="discord-category-header">
        <div className="discord-category-title-wrap">
          <h3 id="cat-superadmin-authority" className="discord-category-title">
            Superadmin Only
          </h3>
          <span className="discord-cat-count-chip">
            {SUPERADMIN_EXCLUSIVE_AUTHORITIES.length} / {SUPERADMIN_EXCLUSIVE_AUTHORITIES.length}
          </span>
        </div>
      </div>
      <div className="discord-permissions-list">
        {SUPERADMIN_EXCLUSIVE_AUTHORITIES.map((item) => (
          <div key={item.key} className="discord-perm-row enabled">
            <div className="discord-perm-info">
              <div className="discord-perm-title">{item.title}</div>
              <p className="discord-perm-description">{item.description}</p>
            </div>
            <div className="discord-perm-actions">
              <button
                type="button"
                role="switch"
                aria-checked={true}
                aria-label={`${item.title} (Superadmin only, always on)`}
                title="Superadmin only. Cannot be granted to other accounts."
                disabled
                className="discord-switch active"
              >
                <span className="discord-switch-knob" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
