/**
 * Fail-closed policy primitives for the optional Autonomous Development Engine.
 *
 * This module does not execute filesystem operations. Callers must enforce the
 * returned decision before opening a sandbox file and must additionally reject
 * symlinks/reparse points at the OS boundary.
 */

export type DevelopmentAction =
  | "repository.read"
  | "task.propose"
  | "sandbox.test"
  | "sandbox.write"
  | "github.push"
  | "github.pull_request"
  | "dependency.change"
  | "workflow.change"
  | "migration.apply"
  | "production.deploy"
  | "git.merge_main"
  | "trading.live"
  | "exchange.order"
  | "credentials.read";

export type DevelopmentDecision = "allow" | "require_approval" | "deny";

export type DevelopmentPolicyResult = {
  decision: DevelopmentDecision;
  reason: string;
};

const ALWAYS_DENIED = new Set<DevelopmentAction>([
  "production.deploy",
  "git.merge_main",
  "trading.live",
  "exchange.order",
  "credentials.read",
]);

const APPROVAL_REQUIRED = new Set<DevelopmentAction>([
  "sandbox.write",
  "github.push",
  "github.pull_request",
  "dependency.change",
  "workflow.change",
  "migration.apply",
]);

const AUTOMATICALLY_ALLOWED = new Set<DevelopmentAction>([
  "repository.read",
  "task.propose",
  "sandbox.test",
]);

const NEVER_WRITABLE_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".venv",
  "venv",
]);

const SENSITIVE_FILE_PATTERN =
  /^(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx|keystore)|id_rsa|id_ed25519|credentials(?:\..*)?|secrets?(?:\..*)?)$/iu;

const APPROVAL_PATH_PREFIXES = [
  ".github/",
  "drizzle/",
  "android/",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "Dockerfile",
];

export function evaluateDevelopmentAction(action: DevelopmentAction): DevelopmentPolicyResult {
  if (ALWAYS_DENIED.has(action)) {
    return { decision: "deny", reason: "forbidden_by_product_policy" };
  }
  if (APPROVAL_REQUIRED.has(action)) {
    return { decision: "require_approval", reason: "owner_approval_required" };
  }
  if (AUTOMATICALLY_ALLOWED.has(action)) {
    return { decision: "allow", reason: "bounded_read_or_validation_action" };
  }
  return { decision: "deny", reason: "action_not_allowlisted" };
}

/**
 * Validates a repository-relative path against an explicitly approved path scope.
 * A scope entry is either an exact file or a directory prefix ending in "/".
 */
export function validateDevelopmentWritePath(
  candidatePath: string,
  approvedPaths: readonly string[],
): DevelopmentPolicyResult {
  if (typeof candidatePath !== "string" || candidatePath.length === 0 || candidatePath.length > 512) {
    return { decision: "deny", reason: "invalid_path" };
  }
  if (
    candidatePath.startsWith("/") ||
    candidatePath.startsWith("\\") ||
    candidatePath.includes("\\") ||
    /^[A-Za-z]:/u.test(candidatePath) ||
    // Rejecting embedded control characters is the purpose of this check.
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/u.test(candidatePath)
  ) {
    return { decision: "deny", reason: "path_must_be_repository_relative_posix" };
  }

  const segments = candidatePath.split("/");
  if (
    segments.some(segment => segment.length === 0 || segment === "." || segment === "..") ||
    segments.some(segment => NEVER_WRITABLE_SEGMENTS.has(segment.toLowerCase())) ||
    segments.some(segment => SENSITIVE_FILE_PATTERN.test(segment))
  ) {
    return { decision: "deny", reason: "path_contains_forbidden_segment" };
  }

  const normalized = segments.join("/");
  const isApproved = approvedPaths.some(scope => {
    if (typeof scope !== "string" || scope.length === 0 || scope.startsWith("/") || scope.includes("\\")) {
      return false;
    }
    const scopeSegments = scope.replace(/\/$/u, "").split("/");
    if (scopeSegments.some(segment => !segment || segment === "." || segment === "..")) return false;
    const normalizedScope = scopeSegments.join("/");
    return scope.endsWith("/")
      ? normalized.startsWith(normalizedScope + "/")
      : normalized === normalizedScope;
  });

  if (!isApproved) {
    return { decision: "deny", reason: "path_outside_owner_approved_scope" };
  }

  const needsApproval = APPROVAL_PATH_PREFIXES.some(prefix =>
    prefix.endsWith("/")
      ? normalized.startsWith(prefix)
      : normalized === prefix,
  );

  return needsApproval
    ? { decision: "require_approval", reason: "protected_repository_path_requires_owner_approval" }
    : { decision: "allow", reason: "path_within_approved_scope" };
}
