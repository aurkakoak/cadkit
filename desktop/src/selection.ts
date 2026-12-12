import type { GeometrySelection } from "./types";
export function compactSelection(selection: GeometrySelection | null) {
  return (
    selection && {
      ...selection,
      entities: selection.entities.map(({ outline, ...item }) => item),
    }
  );
}
