/** Metres between centres. Below `reach`, the sum of both half wingspans, the wings touch: hide there, and show again a little further out to avoid flicker. */
export const overlaps = (gap: number, hidden: boolean, reach = 11.5): boolean => gap < (hidden ? reach * 1.22 : reach);
