/** "0-5" (the contract's value) -> "0–5" (as the design shows it). */
export function bucketLabel(bucket: string): string {
  return bucket.replace('-', '–');
}

/** "Kochi Tides" -> "Kochi", for headers and tabs with little room. */
export function shortTeamName(name: string): string {
  return name.split(' ')[0] ?? name;
}

export function pluralize(count: number, singular: string, plural: string = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
