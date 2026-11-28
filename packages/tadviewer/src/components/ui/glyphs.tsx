/*
 * The mock-up's own line icons (drawn on a 16-unit grid), where it doesn't
 * use a stock one: sort arrows, pivot, filter, format, hide, and a tick.
 * Plus, in the same style, A to Z (for listing columns by name).
 */
import * as React from "react";

export const Glyph: React.FC<{
  size?: number;
  stroke?: number;
  children: React.ReactNode;
}> = ({ size = 14, stroke = 1.5, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const SortUpGlyph = ({ size = 14, stroke = 1.6 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M8 13V3.5M4 7.5l4-4 4 4" />
  </Glyph>
);

export const SortDownGlyph = ({ size = 14, stroke = 1.6 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M8 3v9.5M4 8.5l4 4 4-4" />
  </Glyph>
);

export const PivotGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M3 3h4M5 3v9.5h3.5M5 8h3.5" />
    <circle cx="11" cy="8" r="1.4" />
    <circle cx="11" cy="12.5" r="1.4" />
  </Glyph>
);

/** The Columns shelf's: a column for each value. */
export const ColPivotGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
    <path d="M2.5 6h11M6.17 6v7.5M9.83 6v7.5" />
  </Glyph>
);

/** The Values shelf's: the values spread over the new columns. */
export const ValuesGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M12 3.5H4.5l4 4.5-4 4.5H12" />
  </Glyph>
);

export const FilterGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M2.5 3.5h11l-4.25 5.25v3.75l-2.5 1.25v-5z" />
  </Glyph>
);

/** A filtered column's mark in the grid header: a solid funnel. */
export const FilledFilterGlyph = ({ size = 11 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M2 3h12l-4.5 5.5v4.25L6.5 14V8.5z" />
  </svg>
);

export const ArrowRightGlyph = ({ size = 13, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" />
  </Glyph>
);

export const ChevronDownGlyph = ({ size = 14, stroke = 1.7 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
  </Glyph>
);

export const ChevronRightGlyph = ({ size = 14, stroke = 1.7 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="m6.5 4.5 3.5 3.5-3.5 3.5" />
  </Glyph>
);

export const FormatGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M3 12.5h10M5 10l3-7 3 7M6.2 7.5h3.6" />
  </Glyph>
);

export const HideGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M2.5 8s2-4 5.5-4c1.1 0 2.1.4 2.9.9M13.5 8s-2 4-5.5 4c-1.1 0-2.1-.4-2.9-.9" />
    <path d="M3 3l10 10" />
  </Glyph>
);

export const TickGlyph = ({ size = 13, stroke = 2 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="m3.5 8.5 3 3 6-7" />
  </Glyph>
);

/** A to Z: a down arrow beside an A over a Z (larger letters than Lucide's, to read at 16px). */
export const AZGlyph = ({ size = 16, stroke = 1.35 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M4.5 2v12M2 11.5l2.5 2.5 2.5-2.5" />
    <path d="M9 7l2.5-5.25L14 7M9.85 5.2h3.3" />
    <path d="M9.25 9h4.5l-4.5 5.25h4.5" />
  </Glyph>
);

/** The Sort shelf's mark: arrows up and down. */
export const SortRowsGlyph = ({ size = 12, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5" />
  </Glyph>
);

/** Show: an eye. */
export const ShowGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="2" />
  </Glyph>
);

/** Back to the default: an anticlockwise arrow. */
export const ResetGlyph = ({ size = 13, stroke = 1.6 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M3.2 8.6A4.8 4.8 0 1 0 4.6 4.6" />
    <path d="M4.6 1.9v2.9h2.9" />
  </Glyph>
);

/** More: three dots. */
export const MoreGlyph = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="3.5" cy="8" r="1.3" />
    <circle cx="8" cy="8" r="1.3" />
    <circle cx="12.5" cy="8" r="1.3" />
  </svg>
);

/** Close: a cross. */
export const CloseGlyph = ({ size = 12, stroke = 1.8 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
  </Glyph>
);

/** A row's chevron (it turns to point down when the row's card is open). */
export const ChevGlyph = ({ size = 10, stroke = 2 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </Glyph>
);

/** Part of a set: a dash. */
export const DashGlyph = ({ size = 10, stroke = 2.6 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M4 8h8" />
  </Glyph>
);

/** New column: a column with a plus beside it. */
export const NewColumnGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <rect x="2.5" y="2.5" width="6" height="11" rx="1" />
    <path d="M12 5.5v5M9.5 8h5" />
  </Glyph>
);

export const TrashGlyph = ({ size = 14, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </Glyph>
);

export const PlusGlyph = ({ size = 16, stroke = 1.5 }) => (
  <Glyph size={size} stroke={stroke}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Glyph>
);
