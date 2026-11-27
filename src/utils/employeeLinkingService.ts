import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase";
import type { Employee, User, UserRole } from "../types";
import type { UserInviteRecord } from "../firebaseSync";

export type EmployeeLinkResolutionStatus =
  | "linked"
  | "unlinked_missing"
  | "inactive_employee"
  | "uid_mismatch"
  | "duplicate_employees"
  | "uid_conflict";

export interface EmployeeLinkResolution {
  ok: boolean;
  status: EmployeeLinkResolutionStatus;
  employee?: Employee;
  conflictingEmployees?: Employee[];
  matchedBy?: "uid" | "invite" | "user_profile" | "emailLower";
  needsUidBinding?: boolean;
  errorMessage?: string;
}

export const NO_MATCHING_EMPLOYEE_MSG =
  "Your account is authenticated, but no matching employee record was found. Please contact HR to verify your registered email address.";

export function normalizeEmail(email?: string | null): string {
  return (email || "").trim().toLowerCase();
}

export function buildTitleCaseEmailCandidates(rawEmail: string): string[] {
  const trimmed = (rawEmail || "").trim();
  const lower = trimmed.toLowerCase();
  if (!lower || !lower.includes("@")) return [];

  const [local, domain] = lower.split("@");
  if (!local || !domain) return [];

  const variants = new Set<string>();
  if (trimmed && trimmed !== lower) variants.add(trimmed);

  const titleLocal = local
    .split(".")
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ""))
    .join(".");
  if (titleLocal && titleLocal !== local) {
    variants.add(`${titleLocal}@${domain}`);
  }

  const firstCapLocal = local.charAt(0).toUpperCase() + local.slice(1);
  if (firstCapLocal && firstCapLocal !== local) {
    variants.add(`${firstCapLocal}@${domain}`);
  }

  const upperEmail = lower.toUpperCase();
  if (upperEmail !== lower) {
    variants.add(upperEmail);
  }

  return Array.from(variants);
}

export function resolveEmployeeLinkCandidates(params: {
  uid: string;
  email: string;
  employees: Employee[];
  userDoc?: User | null;
  inviteDoc?: UserInviteRecord | null;
  targetRole?: UserRole;
}): EmployeeLinkResolution {
  const { uid, email, employees, userDoc, inviteDoc, targetRole } = params;
  const emailNorm = normalizeEmail(email);

  // Deduplicate by employeeId while preserving non-deleted records
  const dedupedMap = new Map<string, Employee>();
  employees.forEach((emp) => {
    if (!emp || !emp.employeeId || emp.isDeleted) return;
    dedupedMap.set(emp.employeeId, emp);
  });
  const nonDeleted = Array.from(dedupedMap.values());

  // 1. Detect 1-UID-to-many-employees conflict
  const uidMatches = uid ? nonDeleted.filter((e) => e.uid && e.uid === uid) : [];
  if (uidMatches.length > 1) {
    return {
      ok: false,
      status: "uid_conflict",
      conflictingEmployees: uidMatches,
      errorMessage: `Account linking conflict: your Firebase account is linked to multiple employee records (${uidMatches
        .map((e) => e.employeeId)
        .join(", ")}). Please contact HR to resolve the duplicate link.`,
    };
  }

  // 2. Detect multiple employee records sharing the same normalized email
  const emailMatches = emailNorm
    ? nonDeleted.filter(
        (e) =>
          normalizeEmail(e.email) === emailNorm ||
          normalizeEmail(e.emailLower) === emailNorm
      )
    : [];
  if (emailMatches.length > 1) {
    return {
      ok: false,
      status: "duplicate_employees",
      conflictingEmployees: emailMatches,
      errorMessage: `Multiple employee records share your email address (${emailMatches
        .map((e) => e.employeeId)
        .join(", ")}). Please contact HR to correct the duplicate employee records.`,
    };
  }

  // 3. Check explicit UID mapping first (already linked to same UID -> continue normally)
  if (uidMatches.length === 1) {
    const matched = uidMatches[0];
    if (
      matched.status !== "Active" ||
      matched.accountStatus === "Inactive" ||
      matched.accountStatus === "Suspended"
    ) {
      return {
        ok: false,
        status: "inactive_employee",
        employee: matched,
        errorMessage: `Your employee record (${matched.employeeId}) is currently inactive. Please contact HR Administration.`,
      };
    }
    return {
      ok: true,
      status: "linked",
      employee: matched,
      matchedBy: "uid",
      needsUidBinding: false,
    };
  }

  // 4. Check pre-provisioned invite employeeId or existing /users/{uid}.employeeId
  const explicitEmpId = inviteDoc?.employeeId || userDoc?.employeeId;
  if (explicitEmpId) {
    const explicitMatch = nonDeleted.find((e) => e.employeeId === explicitEmpId);
    if (explicitMatch) {
      if (
        explicitMatch.status !== "Active" ||
        explicitMatch.accountStatus === "Inactive" ||
        explicitMatch.accountStatus === "Suspended"
      ) {
        return {
          ok: false,
          status: "inactive_employee",
          employee: explicitMatch,
          errorMessage: `Your employee record (${explicitMatch.employeeId}) is currently inactive. Please contact HR Administration.`,
        };
      }
      if (explicitMatch.uid && explicitMatch.uid !== uid) {
        return {
          ok: false,
          status: "uid_mismatch",
          employee: explicitMatch,
          errorMessage: `Employee record ${explicitMatch.employeeId} is already linked to a different Firebase user account. Please contact HR for assistance.`,
        };
      }
      const empEmailNorm = normalizeEmail(explicitMatch.email || explicitMatch.emailLower);
      const emailMatchesExplicit = !emailNorm || !empEmailNorm || empEmailNorm === emailNorm;
      if (emailMatchesExplicit || targetRole !== "Employee") {
        return {
          ok: true,
          status: "linked",
          employee: explicitMatch,
          matchedBy: inviteDoc?.employeeId ? "invite" : "user_profile",
          needsUidBinding: !explicitMatch.uid && emailMatchesExplicit,
        };
      }
      return {
        ok: false,
        status: "uid_mismatch",
        employee: explicitMatch,
        errorMessage: `Your authenticated email (${emailNorm}) does not match the registered email on employee record ${explicitMatch.employeeId}. Please contact HR to verify your registered email address.`,
      };
    }
  }

  // 5. Automatic normalized email match (trim + lowercase)
  if (emailMatches.length === 1) {
    const matched = emailMatches[0];
    if (
      matched.status !== "Active" ||
      matched.accountStatus === "Inactive" ||
      matched.accountStatus === "Suspended"
    ) {
      return {
        ok: false,
        status: "inactive_employee",
        employee: matched,
        errorMessage: `Your employee record (${matched.employeeId}) is currently inactive. Please contact HR Administration.`,
      };
    }
    if (matched.uid && matched.uid !== uid) {
      return {
        ok: false,
        status: "uid_mismatch",
        employee: matched,
        errorMessage: `Employee record ${matched.employeeId} is already linked to a different Firebase user account. Please contact HR for assistance.`,
      };
    }
    return {
      ok: true,
      status: "linked",
      employee: matched,
      matchedBy: "emailLower",
      needsUidBinding: !matched.uid,
    };
  }

  // 6. No matching employee record exists
  return {
    ok: false,
    status: "unlinked_missing",
    errorMessage: NO_MATCHING_EMPLOYEE_MSG,
  };
}

export async function fetchCandidateEmployeesFromFirestore(
  uid: string,
  rawEmail: string,
  candidateEmployeeId?: string | null
): Promise<{
  candidates: Employee[];
  permissionDeniedCount: number;
  queryCount: number;
}> {
  const emailNorm = normalizeEmail(rawEmail);
  const titleVariants = buildTitleCaseEmailCandidates(rawEmail);
  const colRef = collection(db, "employees");

  let permissionDeniedCount = 0;
  let queryCount = 0;

  const runListQuery = async (q: ReturnType<typeof query>): Promise<Employee[]> => {
    queryCount++;
    try {
      const snap = await getDocs(q);
      return snap.empty ? [] : snap.docs.map((d) => d.data() as Employee);
    } catch (err: any) {
      if (err?.code === "permission-denied") {
        permissionDeniedCount++;
      }
      return [];
    }
  };

  const runDocLookup = async (empId: string): Promise<Employee[]> => {
    const cleanId = empId.replace(/[^a-zA-Z0-9_\-]/g, "_");
    if (!cleanId) return [];
    queryCount++;
    try {
      const snap = await getDoc(doc(db, "employees", cleanId));
      return snap.exists() ? [snap.data() as Employee] : [];
    } catch (err: any) {
      if (err?.code === "permission-denied") {
        permissionDeniedCount++;
      }
      return [];
    }
  };

  const tasks: Promise<Employee[]>[] = [
    runListQuery(query(colRef, where("uid", "==", uid))),
  ];

  if (emailNorm) {
    tasks.push(runListQuery(query(colRef, where("emailLower", "==", emailNorm))));
    tasks.push(runListQuery(query(colRef, where("email", "==", emailNorm))));
  }

  titleVariants.forEach((variant) => {
    tasks.push(runListQuery(query(colRef, where("email", "==", variant))));
  });

  if (candidateEmployeeId) {
    tasks.push(runDocLookup(candidateEmployeeId));
    tasks.push(runListQuery(query(colRef, where("employeeId", "==", candidateEmployeeId))));
  }

  const results = await Promise.all(tasks);
  const byId = new Map<string, Employee>();
  results.flat().forEach((emp) => {
    if (emp && emp.employeeId && !emp.isDeleted) {
      byId.set(emp.employeeId, emp);
    }
  });

  return {
    candidates: Array.from(byId.values()),
    permissionDeniedCount,
    queryCount,
  };
}
