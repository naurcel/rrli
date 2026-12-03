# RouteX Interaction and Motion

**Document Role:** Specification for pointer interactions, hover/active/focus states, popover choreography, transitions, keyframe animations, and keyboard/reduced-motion accessibility.  
**Last verified against code:** 2026-12-03  
**Related Documents:** [DESIGN_PHILOSOPHY.md](./DESIGN_PHILOSOPHY.md) · [DESIGN_TOKENS.md](./DESIGN_TOKENS.md) · [COMPONENT_DESIGN.md](./COMPONENT_DESIGN.md) · [UI_STATES_AND_FEEDBACK.md](./UI_STATES_AND_FEEDBACK.md)

---

## 1. Motion Signature & Easing Curves

RouteX uses purposeful, low-latency motion to reinforce spatial relationships without delaying user input:

- **Primary Spring-Deceleration Curve:** `cubic-bezier(.22, 1, .36, 1)` — used across page entries, sidebar expansion, popover openings, card entrances, and navigation indicators. It starts briskly and settles softly without overshoot.
- **Standard Micro-Interaction Easing:** `ease` (`0.15s–0.35s`) for color, border, opacity, and hover lift transitions; `ease-out` (`0.22s–0.48s`) for pointer-reactive shadows and date-range refreshes; `ease-in` (`0.16s`) for popover exit animations.

---

## 2. Directional Hover Shadows (`--mouse-shadow-x` / `--mouse-shadow-y`)

Styled in `src/app/globals.css` (search for `--mouse-shadow-x`). The variables default to `--mouse-shadow-x: 0px; --mouse-shadow-y: 2px` on `.login-form-wrap input`, `.search-box`, `.global-search`, `.fleet-card`, `.report-card`, and `.settings-card`.

> **Note (verified 2026-12-03):** no script currently updates these variables; the earlier pointer-tracking component (`MouseReactiveShadows`) no longer exists in `src/components/`. The shadows therefore use the static default offsets above.

1. **Interactive targets:** `.login-form-wrap input, .search-box, .global-search, .global-date-filter, .stat-card, .fleet-card, .report-card, .settings-card`.
2. **Reduced motion:** their transitions are disabled under `prefers-reduced-motion: reduce`.
3. **Surface vs. Recessed Shadow Response:**
   - **Raised Cards & Filters (`.global-date-filter:hover`, `.stat-card:hover`, `.fleet-card:hover`, `.report-card:hover`, `.settings-card:hover`):** Cast an outer directional shadow using `var(--mouse-shadow-x) var(--mouse-shadow-y) 18px rgba(148, 158, 173, .24)` balanced by an opposing highlight `calc(var(--mouse-shadow-x) * -0.7) calc(var(--mouse-shadow-y) * -0.7) 12px rgba(255, 255, 255, .7)`.
   - **Recessed Inputs (`.login-form-wrap input:hover`, `.search-box:hover`):** Cast an **inset** directional shadow (`inset var(--mouse-shadow-x) var(--mouse-shadow-y) 10px ...`) without translating the element (`transform: none !important`).

---

## 3. Hover, Active & Press Feedback

| Element / Selector | Hover Behavior (`:hover`) | Active / Press Behavior (`:active`) |
| :--- | :--- | :--- |
| **Toolbar & Utility Buttons** (`.secondary-button`, `.export-button`, `.filter-button`, `.help-button`, `.pagination button`, `.theme-toggle`, `.report-print-button`) | `transform: translateY(-1px)` (`200ms ease`) | `transform: translateY(0)`; `.secondary-button`, `.export-button`, `.filter-button`, `.pagination button` switch `box-shadow` to `var(--shadow-inset)` |
| **KPI Summary Cards** (`.stat-card`) | `transform: translateY(-2px)`; `background-position: 100% 42%`; `::after` pseudo-element fades in (`opacity: 1`) running `card-border-glow` (`2.8s ease-in-out infinite` pulsing amber inset border and outer glow) | Remains elevated |
| **Owned Fleet Cards** (`.fleet-card`) | `transform: translateY(-4px)`; `::after` pseudo-element runs `fleet-card-highlight` (`2.2s ease-in-out infinite` pulsing `1px→2px` amber inset ring); `.fleet-card-detail-link b` shifts `translateX(3px)` | Standard link activation |
| **Truck Neighbor Cards** (`.truck-profile-neighbor`) | `transform: translateY(-3px)`; border tints toward `--color-accent`; shadow deepens to `--glass-shadow-strong`; arrow `i` shifts `translateX(3px)` | Standard link activation |
| **Sidebar Navigation Links** (`.sidebar nav .nav-item`) | `transform: translateX(3px)`; left `2px` amber indicator bar (`::before`) scales from `scaleY(.35)` to `scaleY(1)` (`opacity: 1`); `.icon` scales to `scale(1.08)` (disabled when `.sidebar.collapsed`) | Navigates and triggers `sidebar-active-in` |
| **Sidebar Collapse Toggle** (`.sidebar-collapse-toggle`) | Color deepens to `--color-accent-deep`; `.icon` scales to `scale(1.15)` with warm amber `text-shadow` glow | Toggles `collapsed` state |
| **Sidebar Footer Avatar** (`.sidebar-footer:hover .avatar`) | `transform: translateY(-2px) rotate(-3deg)`; `box-shadow: 0 5px 12px rgba(148, 158, 173, .2)` | Opens `AccountControl` menu |
| **Custom Select Options** (`.rounded-select-menu button`) | `background: rgba(245, 158, 11, .08); color: var(--color-accent-deep); transform: translateX(2px)` (`150ms ease`) | Selects option and closes menu |
| **Interactive Table Rows** (`.records-card tbody tr.record-row`) | Cell background tints to `color-mix(in srgb, var(--color-accent-soft) 46%, transparent)` (`250ms ease`) | Navigates to the record page (e.g. `/deliveries/[id]`) |

---

## 4. Focus Ring Conventions

All interactive elements use a high-visibility `3px solid var(--color-focus)` (`#f59e0b` in light mode, `#ffd166` in dark mode) outline on `:focus-visible`:

- **Default Global Rule (`src/app/globals.css`):**
  ```css
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible {
    outline: 3px solid var(--color-focus);
    outline-offset: 2px;
  }
  ```
- **Context-Specific Focus Offsets:**
  - `outline-offset: 3px`: `.primary-button`, `.report-print-button`, `.fleet-card-link`, `.truck-profile-neighbor`.
  - `outline-offset: -3px` (inset outline so overflow containers do not clip the ring): `.records-card tbody tr.record-row:focus-visible`, `.dashboard-attention .attention-link:focus-visible`, `.top-truck-link:focus-visible`.
  - `outline: 2px solid var(--color-focus); outline-offset: 2px`: `.sortable-table-header:focus-visible`, `.truck-profile-editor select:focus-visible`.
  - **Custom Non-Outline Focus Indicators:** `.date-picker-grid button:focus-visible` and `.date-picker-months button:focus-visible` suppress the default outline and apply `background: var(--color-accent-soft); color: var(--color-accent-deep)`. SVG `.chart-point:focus-visible` enlarges the point radius (`r: 6; stroke-width: 3`) with an amber drop-shadow and displays `.chart-point-tooltip`.

---

## 5. Popover, Dropdown & Chart Choreography

### 5.1 Custom Select (`RoundedSelect`)
- **Open:** Renders `.rounded-select-menu` with `dropdown-pop` (`160ms cubic-bezier(.22, 1, .36, 1)`, `opacity: 0 → 1`, `translateY(-5px) scale(.98) → translateY(0) scale(1)`).
- **Close:** The menu unmounts immediately. (`globals.css` still defines `.rounded-select-menu.closing` / `dropdown-pop-out`, but `src/components/rounded-select.tsx` no longer applies a closing state.)
- **Dismissal:** Closes automatically on outside `pointerdown` or `Escape` keydown.

### 5.2 Global Date-Range Picker (`GlobalDateRangePicker`)
- **Open:** Plays `date-picker-open` (`200ms cubic-bezier(.22, 1, .36, 1)`, `translateY(-7px) scale(.985) → translateY(0) scale(1)`). On open, a `requestAnimationFrame` callback moves keyboard focus to `.date-picker-grid button.selected` (or the dialog container).
- **Two-Click Selection:** First date click sets `draftStart` and clears `draftEnd` (displaying `"Select an end date"`). Second date click orders `[startDate, endDate]` chronologically, commits `setRange`, closes the popover, and restores focus to `triggerRef`.
- **Dismissal:** Outside `mousedown` closes the popover; `Escape` closes the popover and returns focus to `triggerRef`.

### 5.3 Continuous SVG Chart Scrubbing (`RevenueChart`)
- Implemented in `src/features/dashboard/components/DashboardFinancialChart.tsx` (`selectClosestPoint`):
  - Moving the pointer anywhere across the `<svg className="revenue-chart">` triggers `onPointerMove`, which maps `event.clientX` into the SVG's `720px` viewBox coordinate space and selects the closest data point horizontally (`selectClosestPoint`).
  - As the user scrubs horizontally across the chart, the active point highlight and `.chart-point-tooltip` transition smoothly from point to point without flickering or disappearing until `onPointerLeave`.

---

## 6. Page Transitions & Staggered Entry Cascades

| Animation Name | Duration & Easing | Trigger & Visual Effect |
| :--- | :--- | :--- |
| **`route-content-in`** | `560ms cubic-bezier(.22, 1, .36, 1) backwards` | Applied to `.route-template .main-content > .content-wrap` on route navigation (`opacity: .35 → 1`, `translateY(8px) scale(.998) → 0`). |
| **`heading-gradient-shift`** | `9s ease-in-out infinite alternate` | Continuous ambient background-position shift (`0% → 50% → 100%`) on `.page-intro h1` (`8s` on `.dashboard-welcome h1`). |
| **`dashboard-element-in`** | `520ms cubic-bezier(.22, 1, .36, 1) backwards` | Staggered entry cascade across Dashboard sections (`delays: .07s` welcome, `.13s–.28s` stat cards, `.31s` insights, `.33s–.51s` columns & rows, `.54s` scope note). |
| **`dashboard-range-refresh`** | `220ms ease-out` container + `340ms–500ms` child stagger | Triggered when `rangeKey` (`formatDateRange(range)`) changes on Dashboard; animates `.revenue-chart` via `dashboard-chart-refresh` (`scaleY(.98) → scaleY(1)` from bottom origin). |
| **`fleet-card-in` & `table-row-in`** | `550ms` (cards, `60ms` stagger) / `420ms` (rows, `40ms` stagger) | Staggered vertical (`translateY(14px)`) and horizontal (`translateX(-6px)`) entry for fleet cards and table rows. |
| **`login-surface-in` & `login-surface-out`** | `550ms` entry / `420ms` exit | Blurs (`3px → 0`) and scales (`.995 → 1`) the login split panels on load. The exit keyframes (`.login-exiting`) are defined in CSS but no component currently applies that class. |
| **View Transitions** (`route-heading`, `active-sidebar-item`) | `650ms` (`route-heading`) / `550ms` (`active-sidebar-item`) | Named CSS View Transition groups (root page view transition is disabled via `@view-transition { navigation: none }` and `::view-transition-group(root) { animation: none !important }`). |

---

## 7. Reduced-Motion & Keyboard Accessibility

1. **Global Reduced-Motion Override (`src/app/globals.css`):**
   ```css
   @media (prefers-reduced-motion: reduce) {
     *, *::before, *::after {
       animation-duration: .01ms !important;
       animation-iteration-count: 1 !important;
       scroll-behavior: auto !important;
       transition-duration: .01ms !important;
     }
   }
   ```
2. **Keyboard Row Activation:** Selectable table rows (`tr.record-row`) carry `tabIndex={0}` and an `onKeyDown` handler that activates the row on `Enter` or `Space` (`event.preventDefault()`).
3. **Preventing Initial Sidebar Layout Jump:** `OperationalSidebar` adds `.sidebar-ready` only after mount (`sidebarReady` state), so `.sidebar:not(.sidebar-ready)` suppresses unintended initial width transitions.

