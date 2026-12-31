export function aliasToken(value: unknown): value is string;
export function subcommandPath(value: unknown): value is string;
export function hasParentCommand(paths: Set<string>): boolean;
