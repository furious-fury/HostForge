/** The API calls a project an "application". Users only see "project". */
export function eventTypeLabel(type: string) {
  return type === "application" ? "project" : type
}
