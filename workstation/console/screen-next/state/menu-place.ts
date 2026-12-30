// Where an open list hangs (T-249): from the right edge of its button, or from the left one. No Herdr here.
export type ListPlace = { top: number; left?: number; right?: number; width?: number };

/** The corner of the menu pinned to its anchor: the right one when the place is given from the right edge, else the left one. */
export const menuAnchor = (place: ListPlace): "top_right" | "top_left" => (place.right !== undefined ? "top_right" : "top_left");
