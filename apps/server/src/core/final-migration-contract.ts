/** Absolute roots for one snapshot. Only the staged copy may be written. */
export interface MigrationRoots {
  /** Logical destination for stored paths only. Never use this field for I/O. */
  readonly finalState: string;
  readonly machine: string;
  readonly ownerData: string;
  readonly state: string;
}

export interface MigrationBlocker {
  readonly code: string;
  readonly step: string;
}

/** Only aggregate counts and stable codes cross the migration boundary. */
export interface MigrationReport {
  readonly blockers: readonly MigrationBlocker[];
  readonly counts: Readonly<Record<string, number>>;
}
