import {
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  collection,
  getDocs,
  getDoc,
  query,
  where,
} from "firebase/firestore";
import { db, auth, handleFirestoreError, getFirebaseErrorMessage, OperationType } from "./firebase";
import { fetchCandidateEmployeesFromFirestore, normalizeEmail } from "./utils/employeeLinkingService";
import type {
  User,
  Department,
  Employee,
  AttendanceRecord,
  LeaveRecord,
  LeaveEntitlement,
  EmployeeLeaveBalance,
  LeaveCarryOverRecord,
  LeaveBalanceAdjustment,
  LeaveImportLog,
  LeaveTypeConfig,
  PublicHoliday,
  CompanyConfig,
  ActivityLog,
  FamilyMember,
  MedicalExpense,
  SalaryComponent,
  TaxConfiguration,
  PayrollPeriod,
  EmployeeSalaryStructure,
  PayrollRecord,
  Payslip,
  PayslipDistributionLog,
  PayrollApproval,
  PayrollImportLog,
  PayrollSettings,
  EmailActivityLog,
  SystemRole,
  RolePermissions,
  HRRequest,
  EmployeeNotification,
  DriveAssociation,
  SalaryAdjustmentRequest,
  TrainingRecord,
  PerformanceEvaluation,
  EmployeeBenefit,
} from "./types";
import type { AppState } from "./dbStore";
import {
  DEFAULT_ROLES,
  getDefaultRolePermissions,
  normalizeRolePermissions,
  enforceAdminSafeguard,
  resolveUserPermissions,
  hasPermission,
  FIRESTORE_SYNC_ERROR_MSG,
} from "./utils/rbacUtils";

export interface FirestoreSyncResult {
  ok: boolean;
  code?: string;
  error?: string;
}

export interface UserInviteRecord {
  email: string;
  fullName?: string;
  role: string;
  employeeId?: string | null;
  status: string;
  updatedBy?: string;
  updatedDate?: string;
}

export interface WorkspaceHydrationResult {
  hydrated: Partial<AppState>;
  syncErrors: Record<string, string>;
}

function sanitizePayloadForFirestore(collectionName: string, data: any, currentUid?: string) {
  const sanitizedData = JSON.parse(JSON.stringify(data, (_, v) => (v === undefined ? null : v)));
  if (collectionName === "users" && sanitizedData && typeof sanitizedData === "object") {
    sanitizedData.password = "";
    if (currentUid && (sanitizedData.ownerUid === undefined || sanitizedData.ownerUid === null)) {
      sanitizedData.ownerUid = currentUid;
    }
  }
  return sanitizedData;
}

/**
 * Synchronizes a single document record to its corresponding Firestore collection.
 */
export async function syncRecordToFirestore(
  collectionName: string,
  id: string,
  data: any
): Promise<FirestoreSyncResult> {
  if (!auth.currentUser) {
    console.warn(`[Firestore Sync] Skipped write to ${collectionName}/${id}: No authenticated session.`);
    return { ok: false, code: "unauthenticated", error: "No active authenticated session." };
  }
  const cleanId = id.replace(/[^a-zA-Z0-9_\-]/g, "_");
  const isInitialSelfRegistration =
    collectionName === "users" && cleanId === auth.currentUser.uid;
  if (!auth.currentUser.emailVerified && !isInitialSelfRegistration) {
    return {
      ok: false,
      code: "permission-denied",
      error: "Account email verification is required before writing to Cloud Firestore.",
    };
  }
  try {
    const docRef = doc(db, collectionName, cleanId);
    const sanitizedData = sanitizePayloadForFirestore(collectionName, data, auth.currentUser.uid);
    await setDoc(docRef, sanitizedData);
    return { ok: true };
  } catch (error: any) {
    handleFirestoreError(error, OperationType.WRITE, `${collectionName}/${cleanId}`);
    return {
      ok: false,
      code: error?.code,
      error: error?.message || "Failed to save record to cloud database.",
    };
  }
}

/**
 * Synchronizes an Administrator-provisioned user invite keyed by lowercase email
 * so pre-assigned roles (Accountant, HR Officer, HR Manager, Department Head, etc.)
 * and employeeId bindings are claimed safely upon verified login.
 */
export async function syncUserInviteToFirestore(
  user: Pick<User, "email" | "fullName" | "role" | "employeeId" | "status">,
  actorEmail?: string
): Promise<FirestoreSyncResult> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return { ok: false, code: "permission-denied", error: "Verified Administrator session required." };
  }
  const emailKey = user.email.trim().toLowerCase();
  if (!emailKey || !emailKey.includes("@")) {
    return { ok: false, code: "invalid-argument", error: "Valid email required for user invite." };
  }
  try {
    const payload: UserInviteRecord = {
      email: emailKey,
      fullName: user.fullName?.trim() || emailKey.split("@")[0],
      role: user.role,
      employeeId: user.employeeId || null,
      status: user.status || "Active",
      updatedBy: actorEmail || auth.currentUser.email || "Administrator",
      updatedDate: new Date().toISOString().split("T")[0],
    };
    await setDoc(doc(db, "user_invites", emailKey), payload);
    return { ok: true };
  } catch (error: any) {
    handleFirestoreError(error, OperationType.WRITE, `user_invites/${emailKey}`);
    return { ok: false, code: error?.code, error: error?.message };
  }
}

export async function deleteUserInviteFromFirestore(email: string): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  const emailKey = email.trim().toLowerCase();
  if (!emailKey || !emailKey.includes("@")) return;
  try {
    await deleteDoc(doc(db, "user_invites", emailKey));
  } catch {
    // Ignore missing invite document
  }
}

export async function fetchOwnUserInvite(email: string): Promise<UserInviteRecord | null> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return null;
  const emailKey = email.trim().toLowerCase();
  if (!emailKey || !emailKey.includes("@")) return null;
  try {
    const snap = await getDoc(doc(db, "user_invites", emailKey));
    return snap.exists() ? (snap.data() as UserInviteRecord) : null;
  } catch {
    return null;
  }
}

export interface AutoLinkExecutionResult {
  ok: boolean;
  code?: string;
  error?: string;
  updatedEmployee?: Employee;
  auditLog?: ActivityLog;
}

export async function bindOwnUidToEmployeeDoc(
  employee: Employee,
  uid: string,
  email: string,
  userRole: string = "Employee"
): Promise<AutoLinkExecutionResult> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return {
      ok: false,
      code: "permission-denied",
      error: "Verified email authentication is required before automatic account linking.",
    };
  }
  if (auth.currentUser.uid !== uid) {
    return {
      ok: false,
      code: "uid_mismatch",
      error: "Authenticated Firebase UID does not match the active user session.",
    };
  }

  const emailLower = normalizeEmail(email || auth.currentUser.email || employee.email);

  // Server-side Firebase ID token verification when Express backend is active
  try {
    const idToken = await auth.currentUser.getIdToken();
    const verifyRes = await fetch("/api/auth/verify-linking-session", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
    });
    if (verifyRes.status === 401 || verifyRes.status === 403) {
      const payload = await verifyRes.json().catch(() => ({}));
      return {
        ok: false,
        code: "permission-denied",
        error: payload?.error || "Server-side Firebase session verification failed.",
      };
    }
    if (verifyRes.ok) {
      const verified = await verifyRes.json().catch(() => null);
      if (verified && (verified.uid !== uid || normalizeEmail(verified.email) !== emailLower)) {
        return {
          ok: false,
          code: "uid_mismatch",
          error: "Session identity mismatch detected by server verification.",
        };
      }
    }
  } catch {
    // If Express verification endpoint is unavailable in static preview,
    // Cloud Firestore Security Rules enforce cryptographic request.auth verification server-side.
  }

  const cleanId = employee.employeeId.replace(/[^a-zA-Z0-9_\-]/g, "_");
  const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
  const logId = `LOG${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const empRef = doc(db, "employees", cleanId);
  const logRef = doc(db, "logs", logId);

  try {
    let linkedEmployee: Employee | undefined;
    let createdLog: ActivityLog | undefined;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(empRef);
      if (!snap.exists()) {
        throw { code: "not-found", message: "Employee record no longer exists in Firestore." };
      }
      const existingData = snap.data() as Employee;
      if (existingData.isDeleted || existingData.status !== "Active" || existingData.accountStatus === "Inactive" || existingData.accountStatus === "Suspended") {
        throw {
          code: "inactive_employee",
          message: `Your employee record (${existingData.employeeId}) is currently inactive. Please contact HR Administration.`,
        };
      }
      if (existingData.uid && existingData.uid !== uid) {
        throw {
          code: "uid_mismatch",
          message: `Employee record ${existingData.employeeId} is already linked to a different Firebase user account. Please contact HR for assistance.`,
        };
      }
      const docEmailLower = normalizeEmail(existingData.email || existingData.emailLower);
      if (!docEmailLower || docEmailLower !== emailLower) {
        throw {
          code: "email_mismatch",
          message: `Your authenticated email (${emailLower}) does not match the registered email on employee record ${existingData.employeeId}. Please contact HR to verify your registered email address.`,
        };
      }

      const alreadyLinkedToSameUid = existingData.uid === uid;
      if (!alreadyLinkedToSameUid) {
        tx.update(empRef, {
          uid,
          emailLower,
          accountLinkedAt: nowStamp,
          accountLinkedBy: emailLower,
        });

        createdLog = {
          id: logId,
          timestamp: nowStamp,
          userId: uid,
          userEmail: emailLower,
          userRole: existingData.role || userRole || "Employee",
          module: "Authentication",
          action: "Automatic Account Linked",
          recordEntity: existingData.employeeId,
          details: `Automatically linked verified Firebase UID ${uid} (${emailLower}) to employee ${existingData.employeeId} (${existingData.fullName})`,
        };
        tx.set(logRef, createdLog);
      }

      linkedEmployee = {
        ...existingData,
        uid,
        emailLower,
        accountLinkedAt: existingData.accountLinkedAt || nowStamp,
        accountLinkedBy: existingData.accountLinkedBy || emailLower,
      };
    });

    return {
      ok: true,
      updatedEmployee: linkedEmployee,
      auditLog: createdLog,
    };
  } catch (error: any) {
    return {
      ok: false,
      code: error?.code || "linking-error",
      error: error?.message || "Failed to link Firebase Authentication UID to employee record.",
    };
  }
}

/**
 * Synchronizes a batch of document records to a Firestore collection using writeBatch,
 * respecting Firestore's 500-write limit per batch operation.
 */
export async function syncBatchRecordsToFirestore(
  collectionName: string,
  records: { id: string; data: any }[]
): Promise<{ successCount: number; failedCount: number; errors: string[] }> {
  if (records.length === 0) {
    return { successCount: 0, failedCount: 0, errors: [] };
  }

  if (!auth.currentUser) {
    console.warn(`[Firestore Sync] Skipped batch write to ${collectionName}: No authenticated session.`);
    return { successCount: records.length, failedCount: 0, errors: [] };
  }
  if (!auth.currentUser.emailVerified) {
    return {
      successCount: 0,
      failedCount: records.length,
      errors: ["Account email verification is required before batch writing to Cloud Firestore."],
    };
  }

  let successCount = 0;
  let failedCount = 0;
  const errors: string[] = [];

  const BATCH_SIZE = 450;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const chunk = records.slice(i, i + BATCH_SIZE);
    try {
      const batch = writeBatch(db);
      chunk.forEach((rec) => {
        const cleanId = rec.id.replace(/[^a-zA-Z0-9_\-]/g, "_");
        const docRef = doc(db, collectionName, cleanId);
        const sanitizedData = sanitizePayloadForFirestore(collectionName, rec.data, auth.currentUser?.uid);
        batch.set(docRef, sanitizedData);
      });
      await batch.commit();
      successCount += chunk.length;
    } catch (batchErr: any) {
      console.warn(
        `[Cloud Batch Sync Warning] Batch commit failed for ${collectionName}, falling back to individual writes:`,
        batchErr
      );
      for (const rec of chunk) {
        try {
          const cleanId = rec.id.replace(/[^a-zA-Z0-9_\-]/g, "_");
          const docRef = doc(db, collectionName, cleanId);
          const sanitizedData = sanitizePayloadForFirestore(collectionName, rec.data, auth.currentUser?.uid);
          await setDoc(docRef, sanitizedData);
          successCount++;
        } catch (indErr: any) {
          failedCount++;
          const msg = `Record ${rec.id}: ${indErr?.message || String(indErr)}`;
          errors.push(msg);
          handleFirestoreError(indErr, OperationType.WRITE, `${collectionName}/${rec.id}`);
        }
      }
    }
  }

  return { successCount, failedCount, errors };
}

export interface LeaveLedgerBatchInput {
  leaves?: LeaveRecord[];
  entitlements?: LeaveEntitlement[];
  balances?: EmployeeLeaveBalance[];
  carryOvers?: LeaveCarryOverRecord[];
  adjustments?: LeaveBalanceAdjustment[];
  leaveTypes?: LeaveTypeConfig[];
  auditLog?: ActivityLog;
  activityLog?: ActivityLog;
  importLog?: LeaveImportLog;
}

/**
 * Atomically persists leave transactions, entitlements, carry-overs, adjustments,
 * recalculated balances, and audit logs using Firestore writeBatch (450-op chunked).
 */
export async function commitLeaveLedgerBatch(
  input: LeaveLedgerBatchInput
): Promise<FirestoreSyncResult> {
  const ops: { collectionName: string; id: string; data: any }[] = [];

  (input.leaves || []).forEach((item) => {
    if (item?.id) ops.push({ collectionName: "leaves", id: item.id, data: item });
  });
  (input.entitlements || []).forEach((item) => {
    if (item?.id) ops.push({ collectionName: "leave_entitlements", id: item.id, data: item });
  });
  (input.balances || []).forEach((item) => {
    if (item?.id) ops.push({ collectionName: "leave_balances", id: item.id, data: item });
  });
  (input.carryOvers || []).forEach((item) => {
    if (item?.id) ops.push({ collectionName: "leave_carry_overs", id: item.id, data: item });
  });
  (input.adjustments || []).forEach((item) => {
    if (item?.id) ops.push({ collectionName: "leave_adjustments", id: item.id, data: item });
  });
  (input.leaveTypes || []).forEach((item) => {
    if (item?.id) ops.push({ collectionName: "leave_types", id: item.id, data: item });
  });
  if (input.auditLog?.id) {
    ops.push({ collectionName: "leave_audit_logs", id: input.auditLog.id, data: input.auditLog });
  }
  if (input.activityLog?.id) {
    ops.push({ collectionName: "logs", id: input.activityLog.id, data: input.activityLog });
  }
  if (input.importLog?.id) {
    ops.push({ collectionName: "leave_import_logs", id: input.importLog.id, data: input.importLog });
  }

  if (ops.length === 0) return { ok: true };

  if (!auth.currentUser) {
    console.warn("[Firestore Sync] Skipped leave ledger batch write: No authenticated session.");
    return { ok: false, code: "unauthenticated", error: "No active authenticated session." };
  }
  if (!auth.currentUser.emailVerified) {
    return {
      ok: false,
      code: "permission-denied",
      error: "Account email verification is required before writing leave records to Cloud Firestore.",
    };
  }

  const BATCH_SIZE = 450;
  try {
    for (let i = 0; i < ops.length; i += BATCH_SIZE) {
      const chunk = ops.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        const cleanId = op.id.replace(/[^a-zA-Z0-9_\-]/g, "_");
        const ref = doc(db, op.collectionName, cleanId);
        const payload = sanitizePayloadForFirestore(op.collectionName, op.data, auth.currentUser?.uid);
        batch.set(ref, payload);
      });
      await batch.commit();
    }
    return { ok: true };
  } catch (error: any) {
    handleFirestoreError(error, OperationType.WRITE, ops[0] ? `${ops[0].collectionName}/${ops[0].id}` : "leave_balances");
    return {
      ok: false,
      code: error?.code,
      error: error?.message || "Failed to persist leave ledger batch to Cloud Firestore.",
    };
  }
}

/**
 * Deletes a document from the corresponding Firestore collection.
 */
export async function deleteRecordFromFirestore(
  collectionName: string,
  id: string
): Promise<FirestoreSyncResult> {
  if (!auth.currentUser) {
    console.warn(`[Firestore Sync] Skipped delete on ${collectionName}/${id}: No authenticated session.`);
    return { ok: false, code: "unauthenticated", error: "No active authenticated session." };
  }
  if (!auth.currentUser.emailVerified) {
    return {
      ok: false,
      code: "permission-denied",
      error: "Account email verification is required before deleting records.",
    };
  }
  const cleanId = id.replace(/[^a-zA-Z0-9_\-]/g, "_");
  try {
    const docRef = doc(db, collectionName, cleanId);
    await deleteDoc(docRef);
    return { ok: true };
  } catch (error: any) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${cleanId}`);
    return {
      ok: false,
      code: error?.code,
      error: error?.message || "Failed to delete record from cloud database.",
    };
  }
}

/**
 * Synchronizes a whole list of records to Firestore.
 */
export async function syncCollectionToFirestore(
  collectionName: string,
  records: any[],
  idKey: string
): Promise<void> {
  if (!auth.currentUser) {
    console.warn(`[Firestore Sync] Skipped collection sync for ${collectionName}: No authenticated session.`);
    return;
  }
  for (const record of records) {
    const id = record[idKey];
    if (id) {
      await syncRecordToFirestore(collectionName, String(id), record);
    }
  }
}

async function fetchCollectionSafe<T>(
  collectionName: string,
  filterField?: string,
  filterValue?: string,
  userRole?: string,
  syncErrors?: Record<string, string>
): Promise<T[] | null> {
  try {
    const colRef = collection(db, collectionName);
    const q =
      filterField && filterValue !== undefined
        ? query(colRef, where(filterField, "==", filterValue))
        : colRef;
    const snap = await getDocs(q);
    if (syncErrors && collectionName in syncErrors) {
      delete syncErrors[collectionName];
    }
    if (snap.empty) return [];
    return snap.docs.map((d) => d.data() as T);
  } catch (err: any) {
    handleFirestoreError(err, OperationType.LIST, collectionName, userRole);
    if (syncErrors) {
      syncErrors[collectionName] =
        err?.code === "permission-denied"
          ? getFirebaseErrorMessage(err, FIRESTORE_SYNC_ERROR_MSG, userRole)
          : FIRESTORE_SYNC_ERROR_MSG;
    }
    return null;
  }
}

async function fetchEmployeeScopedRecords<T extends { id?: string }>(
  collectionName: string,
  employeeId: string,
  normalizedEmail: string,
  userRole: string,
  emailFieldCandidates: string[] = ["employeeEmail"],
  nestedSubcollectionName?: string,
  allowEmailFallback: boolean = true,
  syncErrors?: Record<string, string>,
  ownerUid?: string
): Promise<T[]> {
  const byId = new Map<string, T>();
  const addItems = (items: T[] | null) => {
    if (!items) return;
    items.forEach((item, idx) => {
      const key = String(item?.id || `${collectionName}_${idx}_${JSON.stringify(item).slice(0, 32)}`);
      if (!byId.has(key)) byId.set(key, item);
    });
  };

  // Primary query: employeeId == scopedEmpId
  const primary = await fetchCollectionSafe<T>(
    collectionName,
    "employeeId",
    employeeId,
    userRole,
    syncErrors
  );
  addItems(primary);
  let recoveredViaFallback = primary !== null;

  // Secondary UID-scoped fallback query when ownerUid is stored on records
  if (ownerUid) {
    try {
      const uidSnap = await getDocs(
        query(collection(db, collectionName), where("ownerUid", "==", ownerUid))
      );
      recoveredViaFallback = true;
      if (!uidSnap.empty) {
        addItems(uidSnap.docs.map((d) => d.data() as T));
      }
    } catch {
      // Optional ownerUid query fallback; primary query governs sync state
    }
  }

  // Secondary email-based fallback queries ONLY for collections whose security rules permit owner email matching
  if (allowEmailFallback && normalizedEmail && emailFieldCandidates.length > 0) {
    for (const fieldName of emailFieldCandidates) {
      try {
        const snap = await getDocs(
          query(collection(db, collectionName), where(fieldName, "==", normalizedEmail))
        );
        recoveredViaFallback = true;
        if (!snap.empty) {
          addItems(snap.docs.map((d) => d.data() as T));
        }
      } catch {
        // Fallback query failure should not override primary query results
      }
    }
  }

  // Optional nested subcollection fallback under /employees/{cleanEmpId}/{subcol}
  if (nestedSubcollectionName) {
    try {
      const cleanEmpId = employeeId.replace(/[^a-zA-Z0-9_\-]/g, "_");
      const nestedSnap = await getDocs(collection(db, "employees", cleanEmpId, nestedSubcollectionName));
      recoveredViaFallback = true;
      if (!nestedSnap.empty) {
        addItems(nestedSnap.docs.map((d) => d.data() as T));
      }
    } catch {
      // Optional nested subcollection may not exist or have rules enabled yet
    }
  }

  if (recoveredViaFallback && syncErrors && collectionName in syncErrors) {
    delete syncErrors[collectionName];
  }

  return Array.from(byId.values());
}

/**
 * Hydrates authorized workspace collections from Cloud Firestore on login/session restore
 * and returns per-collection sync error diagnostics instead of silently swallowing failures.
 */
export async function hydrateWorkspaceWithDiagnostics(user: User): Promise<WorkspaceHydrationResult> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return { hydrated: {}, syncErrors: {} };
  }

  const hydrated: Partial<AppState> = {};
  const syncErrors: Record<string, string> = {};

  // Shared configuration & RBAC metadata readable by verified signed-in users
  const [
    remoteDepts,
    remoteHolidays,
    remoteRoles,
    remoteRolePerms,
    remoteComponents,
    remotePeriods,
    remoteTaxSnap,
    remotePayrollSettingsSnap,
    remoteConfigSnap,
    remoteAnnouncements,
  ] = await Promise.all([
    fetchCollectionSafe<Department>("departments", undefined, undefined, user.role),
    fetchCollectionSafe<PublicHoliday>("holidays", undefined, undefined, user.role),
    fetchCollectionSafe<SystemRole>("roles", undefined, undefined, user.role),
    fetchCollectionSafe<RolePermissions>("role_permissions", undefined, undefined, user.role),
    fetchCollectionSafe<SalaryComponent>("salary_components", undefined, undefined, user.role),
    fetchCollectionSafe<PayrollPeriod>("payroll_periods", undefined, undefined, user.role),
    getDocs(collection(db, "tax_configurations")).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, "tax_configurations", user.role);
      return null;
    }),
    getDocs(collection(db, "payroll_settings")).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, "payroll_settings", user.role);
      return null;
    }),
    getDoc(doc(db, "config", "company_config")).catch((err) => {
      handleFirestoreError(err, OperationType.GET, "config/company_config", user.role);
      return null;
    }),
    fetchCollectionSafe<EmployeeNotification>("notifications", "category", "announcement", user.role),
  ]);

  if (remoteDepts && remoteDepts.length > 0) hydrated.departments = remoteDepts;
  if (remoteHolidays && remoteHolidays.length > 0) hydrated.holidays = remoteHolidays;

  const roleMap = new Map<string, SystemRole>();
  DEFAULT_ROLES.forEach((dr) => roleMap.set(dr.id, dr));
  (remoteRoles || []).forEach((rr) => {
    if (rr && rr.id) {
      const isSys = DEFAULT_ROLES.some((dr) => dr.id === rr.id);
      roleMap.set(rr.id, { ...rr, isSystem: isSys || rr.isSystem });
    }
  });
  const mergedRoles = Array.from(roleMap.values());
  hydrated.roles = mergedRoles;

  const permMap = new Map<string, RolePermissions>();
  mergedRoles.forEach((r) => {
    permMap.set(r.id, enforceAdminSafeguard(getDefaultRolePermissions(r.id)));
  });
  (remoteRolePerms || []).forEach((rp) => {
    if (rp && rp.roleId) {
      permMap.set(rp.roleId, enforceAdminSafeguard(normalizeRolePermissions(rp)));
    }
  });
  const mergedRolePerms = Array.from(permMap.values());
  hydrated.rolePermissions = mergedRolePerms;

  if (remoteComponents && remoteComponents.length > 0) hydrated.salaryComponents = remoteComponents;
  if (remotePeriods && remotePeriods.length > 0) hydrated.payrollPeriods = remotePeriods;
  if (remoteTaxSnap && !remoteTaxSnap.empty) {
    hydrated.taxConfig = remoteTaxSnap.docs[0].data() as TaxConfiguration;
  }
  if (remotePayrollSettingsSnap && !remotePayrollSettingsSnap.empty) {
    hydrated.payrollSettings = remotePayrollSettingsSnap.docs[0].data() as PayrollSettings;
  }
  if (remoteConfigSnap && remoteConfigSnap.exists()) {
    hydrated.config = remoteConfigSnap.data() as CompanyConfig;
  }

  let combinedNotifications: EmployeeNotification[] = remoteAnnouncements ? [...remoteAnnouncements] : [];

  const isEmployee = user.role === "Employee";
  const scopedEmpId = isEmployee ? user.employeeId : undefined;
  const effectivePerms = resolveUserPermissions(user, mergedRoles, mergedRolePerms);

  if (isEmployee) {
    const canEmpProfile = hasPermission(effectivePerms, "employees", "view");
    const canEmpAttendance = hasPermission(effectivePerms, "attendance", "view");
    const canEmpLeaves = hasPermission(effectivePerms, "leaves", "view");
    const canEmpMedical = hasPermission(effectivePerms, "medical", "view");
    const canEmpPayroll = hasPermission(effectivePerms, "payroll", "view");
    const canEmpRequests = hasPermission(effectivePerms, "requests", "view");
    const canEmpDocuments = hasPermission(effectivePerms, "documents", "view");
    const canEmpTraining = hasPermission(effectivePerms, "training", "view");
    const canEmpNotifications = hasPermission(effectivePerms, "notifications", "view");
    const normUserEmail = normalizeEmail(user.email || "");

    if (!canEmpNotifications) {
      combinedNotifications = [];
    }

    if (scopedEmpId) {
      const cleanScopedId = scopedEmpId.replace(/[^a-zA-Z0-9_\-]/g, "_");
      const [
        remoteOwnEmpSnap,
        remoteAttendance,
        remoteLeaves,
        remoteLeaveEntitlements,
        remoteLeaveBalances,
        remoteLeaveCarryOvers,
        remoteLeaveAdjustments,
        remoteFamily,
        remoteMedical,
        remoteStructures,
        remotePayroll,
        remotePayslips,
        remoteHRRequests,
        remotePersonalNotifs,
        remoteOwnDriveAssocs,
        remoteOwnApprovedSalaryAdjustments,
        remoteTrainingRecords,
        remotePerformanceEvaluations,
        remoteEmployeeBenefits,
      ] = await Promise.all([
        canEmpProfile
          ? getDoc(doc(db, "employees", cleanScopedId)).catch((err) => {
              handleFirestoreError(err, OperationType.GET, `employees/${cleanScopedId}`, user.role);
              syncErrors.employees = getFirebaseErrorMessage(err, "Unable to read your linked Employee Master record.", user.role);
              return null;
            })
          : Promise.resolve(null),
        canEmpAttendance
          ? fetchEmployeeScopedRecords<AttendanceRecord>("attendance", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "attendance", true, syncErrors)
          : Promise.resolve([]),
        canEmpLeaves
          ? fetchEmployeeScopedRecords<LeaveRecord>("leaves", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "leaves", true, syncErrors)
          : Promise.resolve([]),
        canEmpLeaves
          ? fetchEmployeeScopedRecords<LeaveEntitlement>("leave_entitlements", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], undefined, true, syncErrors)
          : Promise.resolve([]),
        canEmpLeaves
          ? fetchEmployeeScopedRecords<EmployeeLeaveBalance>("leave_balances", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], undefined, true, syncErrors)
          : Promise.resolve([]),
        canEmpLeaves
          ? fetchEmployeeScopedRecords<LeaveCarryOverRecord>("leave_carry_overs", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], undefined, true, syncErrors)
          : Promise.resolve([]),
        canEmpLeaves
          ? fetchEmployeeScopedRecords<LeaveBalanceAdjustment>("leave_adjustments", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], undefined, true, syncErrors)
          : Promise.resolve([]),
        canEmpMedical
          ? fetchEmployeeScopedRecords<FamilyMember>("family_members", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "family_members", true, syncErrors, user.id)
          : Promise.resolve([]),
        canEmpMedical
          ? fetchEmployeeScopedRecords<MedicalExpense>("medical_expenses", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "medical_expenses", true, syncErrors, user.id)
          : Promise.resolve([]),
        canEmpPayroll
          ? fetchEmployeeScopedRecords<EmployeeSalaryStructure>("employee_salary_structures", scopedEmpId, normUserEmail, user.role, [], undefined, false, syncErrors)
          : Promise.resolve([]),
        canEmpPayroll
          ? fetchEmployeeScopedRecords<PayrollRecord>("payroll_records", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], undefined, true, syncErrors)
          : Promise.resolve([]),
        canEmpPayroll
          ? fetchEmployeeScopedRecords<Payslip>("payslips", scopedEmpId, normUserEmail, user.role, ["recipientEmail", "employeeEmail"], "payslips", true, syncErrors)
          : Promise.resolve([]),
        canEmpRequests
          ? fetchEmployeeScopedRecords<HRRequest>("hr_requests", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "hr_requests", true, syncErrors)
          : Promise.resolve([]),
        canEmpNotifications
          ? fetchCollectionSafe<EmployeeNotification>("notifications", "recipientEmployeeId", scopedEmpId, user.role, syncErrors)
          : Promise.resolve([]),
        canEmpDocuments
          ? getDocs(
              query(
                collection(db, "drive_associations"),
                where("targetType", "==", "Employee"),
                where("targetId", "==", scopedEmpId)
              )
            )
              .then((snap) => (snap.empty ? [] : snap.docs.map((d) => d.data() as DriveAssociation)))
              .catch((err) => {
                handleFirestoreError(err, OperationType.LIST, "drive_associations", user.role);
                syncErrors.drive_associations = getFirebaseErrorMessage(err, "Unable to load your personal HR documents.", user.role);
                return null;
              })
          : Promise.resolve([]),
        canEmpPayroll
          ? getDocs(
              query(
                collection(db, "salary_adjustments"),
                where("employeeId", "==", scopedEmpId),
                where("status", "==", "Approved")
              )
            )
              .then((snap) => (snap.empty ? [] : snap.docs.map((d) => d.data() as SalaryAdjustmentRequest)))
              .catch((err) => {
                handleFirestoreError(err, OperationType.LIST, "salary_adjustments", user.role);
                syncErrors.salary_adjustments = getFirebaseErrorMessage(err, "Unable to load your approved salary revisions.", user.role);
                return null;
              })
          : Promise.resolve([]),
        canEmpTraining
          ? fetchEmployeeScopedRecords<TrainingRecord>("training_records", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "training_records", true, syncErrors)
          : Promise.resolve([]),
        canEmpTraining
          ? fetchEmployeeScopedRecords<PerformanceEvaluation>("performance_evaluations", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "performance_evaluations", true, syncErrors)
          : Promise.resolve([]),
        canEmpMedical
          ? fetchEmployeeScopedRecords<EmployeeBenefit>("employee_benefits", scopedEmpId, normUserEmail, user.role, ["employeeEmail"], "employee_benefits", true, syncErrors, user.id)
          : Promise.resolve([]),
      ]);

      let ownEmployees: Employee[] = [];
      if (canEmpProfile) {
        if (remoteOwnEmpSnap && remoteOwnEmpSnap.exists() && !(remoteOwnEmpSnap.data() as any).isDeleted) {
          ownEmployees = [remoteOwnEmpSnap.data() as Employee];
          delete syncErrors.employees;
        } else {
          const { candidates } = await fetchCandidateEmployeesFromFirestore(
            user.id,
            user.email || "",
            scopedEmpId
          );
          if (candidates.length > 0) {
            ownEmployees = [candidates[0]];
            delete syncErrors.employees;
          }
        }
      }

      hydrated.employees = ownEmployees.map((e) => ({
        ...e,
        emailLower: e.emailLower || normalizeEmail(e.email),
      }));
      hydrated.attendance = remoteAttendance ? remoteAttendance.filter((a) => !(a as any).isDeleted) : [];
      hydrated.leaves = remoteLeaves ? remoteLeaves.filter((l) => !(l as any).isDeleted) : [];
      hydrated.leaveEntitlements = remoteLeaveEntitlements || [];
      hydrated.leaveBalances = remoteLeaveBalances || [];
      hydrated.leaveCarryOvers = remoteLeaveCarryOvers || [];
      hydrated.leaveAdjustments = remoteLeaveAdjustments || [];
      hydrated.leaveAuditLogs = [];
      hydrated.familyMembers = remoteFamily || [];
      hydrated.medicalExpenses = remoteMedical || [];
      hydrated.salaryStructures = remoteStructures || [];
      hydrated.salaryAdjustments = remoteOwnApprovedSalaryAdjustments || [];
      hydrated.payrollRecords = remotePayroll ? remotePayroll.filter((p) => !(p as any).isDeleted) : [];
      hydrated.payslips = remotePayslips || [];
      hydrated.hrRequests = remoteHRRequests || [];
      hydrated.trainingRecords = remoteTrainingRecords || [];
      hydrated.performanceEvaluations = remotePerformanceEvaluations || [];
      hydrated.employeeBenefits = remoteEmployeeBenefits || [];
      hydrated.driveAssociations = (remoteOwnDriveAssocs || []).filter(
        (d) => d.targetType === "Employee" && d.targetId === scopedEmpId
      );

      if (canEmpNotifications && remotePersonalNotifs) {
        const map = new Map<string, EmployeeNotification>();
        combinedNotifications.forEach((n) => map.set(n.id, n));
        remotePersonalNotifs.forEach((n) => map.set(n.id, n));
        combinedNotifications = Array.from(map.values());
      }
    } else {
      hydrated.employees = [];
      hydrated.attendance = [];
      hydrated.leaves = [];
      hydrated.leaveEntitlements = [];
      hydrated.leaveBalances = [];
      hydrated.leaveCarryOvers = [];
      hydrated.leaveAdjustments = [];
      hydrated.leaveAuditLogs = [];
      hydrated.leaveImportLogs = [];
      hydrated.familyMembers = [];
      hydrated.medicalExpenses = [];
      hydrated.salaryStructures = [];
      hydrated.salaryAdjustments = [];
      hydrated.payrollRecords = [];
      hydrated.payslips = [];
      hydrated.hrRequests = [];
      hydrated.driveAssociations = [];
      hydrated.trainingRecords = [];
      hydrated.performanceEvaluations = [];
      hydrated.employeeBenefits = [];
    }

    hydrated.users = [user];
    hydrated.logs = [];
    hydrated.emailLogs = [];
    hydrated.payslipDistributionLogs = [];
    hydrated.payrollApprovals = [];
    hydrated.payrollImportLogs = [];
    hydrated.leaveImportLogs = [];
  } else {
    // Permission-driven hydration for Administrator, HR Officer, Department Head, Auditor, Accountant, and custom roles
    const canEmployees =
      hasPermission(effectivePerms, "employees", "view") ||
      hasPermission(effectivePerms, "payroll", "view") ||
      hasPermission(effectivePerms, "reports", "view");
    const canAttendance =
      hasPermission(effectivePerms, "attendance", "view") ||
      hasPermission(effectivePerms, "reports", "view", "attendance");
    const canLeaves =
      hasPermission(effectivePerms, "leaves", "view") ||
      hasPermission(effectivePerms, "reports", "view", "leaves");
    const canMedical = hasPermission(effectivePerms, "medical", "view");
    const canTraining = hasPermission(effectivePerms, "training", "view");
    const canRequests = hasPermission(effectivePerms, "requests", "view");
    const canDocuments = hasPermission(effectivePerms, "documents", "view");
    const canAllNotifs =
      user.role === "Administrator" ||
      user.role === "HR Officer" ||
      user.role === "HR Manager" ||
      user.role === "Auditor" ||
      hasPermission(effectivePerms, "notifications", "create");
    const canOwnNotifs =
      !canAllNotifs &&
      hasPermission(effectivePerms, "notifications", "view") &&
      Boolean(user.employeeId);

    const canUsers =
      user.role === "Administrator" ||
      user.role === "HR Officer" ||
      user.role === "HR Manager" ||
      user.role === "Auditor" ||
      hasPermission(effectivePerms, "settings", "view", "users");
    const canAuditLogs = hasPermission(effectivePerms, "reports", "view", "audit");
    const canEmailLogs =
      user.role === "Administrator" ||
      user.role === "HR Officer" ||
      user.role === "HR Manager" ||
      user.role === "Auditor" ||
      hasPermission(effectivePerms, "settings", "view") ||
      hasPermission(effectivePerms, "payroll", "view", "payslips");

    const canPayrollAny = hasPermission(effectivePerms, "payroll", "view");
    const canPayrollApprovals =
      hasPermission(effectivePerms, "payroll", "view", "approval") ||
      hasPermission(effectivePerms, "payroll", "view", "history");
    const canPayrollDistLogs = hasPermission(effectivePerms, "payroll", "view", "payslips");
    const canPayrollImportLogs =
      hasPermission(effectivePerms, "payroll", "view", "csv_import") ||
      hasPermission(effectivePerms, "payroll", "view", "history");
    const canSalaryAdjustments =
      hasPermission(effectivePerms, "payroll", "view", "salary_adjustments") ||
      hasPermission(effectivePerms, "payroll", "view", "salary_setup");

    const canLeaveImportLogs =
      user.role === "Administrator" ||
      user.role === "HR Officer" ||
      user.role === "HR Manager" ||
      user.role === "Auditor" ||
      hasPermission(effectivePerms, "leaves", "view", "import") ||
      hasPermission(effectivePerms, "leaves", "view", "reports");

    const [
      remoteEmployees,
      remoteAttendance,
      remoteLeaves,
      remoteLeaveEntitlements,
      remoteLeaveBalances,
      remoteLeaveCarryOvers,
      remoteLeaveAdjustments,
      remoteLeaveAuditLogs,
      remoteLeaveImportLogs,
      remoteFamily,
      remoteMedical,
      remoteHRRequests,
      remoteNotifs,
      remoteDriveAssocs,
      remoteUsers,
      remoteLogs,
      remoteEmailLogs,
      remoteStructures,
      remotePayrollRecords,
      remotePayslips,
      remoteDistributionLogs,
      remoteApprovals,
      remoteImportLogs,
      remoteSalaryAdjustments,
      remoteTrainingRecords,
      remotePerformanceEvaluations,
      remoteEmployeeBenefits,
    ] = await Promise.all([
      canEmployees ? fetchCollectionSafe<Employee>("employees", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canAttendance ? fetchCollectionSafe<AttendanceRecord>("attendance", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaves ? fetchCollectionSafe<LeaveRecord>("leaves", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaves ? fetchCollectionSafe<LeaveEntitlement>("leave_entitlements", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaves ? fetchCollectionSafe<EmployeeLeaveBalance>("leave_balances", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaves ? fetchCollectionSafe<LeaveCarryOverRecord>("leave_carry_overs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaves ? fetchCollectionSafe<LeaveBalanceAdjustment>("leave_adjustments", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaves ? fetchCollectionSafe<ActivityLog>("leave_audit_logs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canLeaveImportLogs ? fetchCollectionSafe<LeaveImportLog>("leave_import_logs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canMedical ? fetchCollectionSafe<FamilyMember>("family_members", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canMedical ? fetchCollectionSafe<MedicalExpense>("medical_expenses", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canRequests ? fetchCollectionSafe<HRRequest>("hr_requests", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canAllNotifs
        ? fetchCollectionSafe<EmployeeNotification>("notifications", undefined, undefined, user.role, syncErrors)
        : canOwnNotifs
          ? fetchCollectionSafe<EmployeeNotification>(
              "notifications",
              "recipientEmployeeId",
              user.employeeId || "__NONE__",
              user.role,
              syncErrors
            )
          : Promise.resolve(null),
      canDocuments ? fetchCollectionSafe<DriveAssociation>("drive_associations", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canUsers ? fetchCollectionSafe<User>("users", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canAuditLogs ? fetchCollectionSafe<ActivityLog>("logs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canEmailLogs ? fetchCollectionSafe<EmailActivityLog>("email_logs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canPayrollAny ? fetchCollectionSafe<EmployeeSalaryStructure>("employee_salary_structures", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canPayrollAny ? fetchCollectionSafe<PayrollRecord>("payroll_records", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canPayrollAny ? fetchCollectionSafe<Payslip>("payslips", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canPayrollDistLogs ? fetchCollectionSafe<PayslipDistributionLog>("payslip_distribution_logs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canPayrollApprovals ? fetchCollectionSafe<PayrollApproval>("payroll_approvals", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canPayrollImportLogs ? fetchCollectionSafe<PayrollImportLog>("payroll_import_logs", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canSalaryAdjustments ? fetchCollectionSafe<SalaryAdjustmentRequest>("salary_adjustments", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canTraining ? fetchCollectionSafe<TrainingRecord>("training_records", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canTraining ? fetchCollectionSafe<PerformanceEvaluation>("performance_evaluations", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
      canMedical ? fetchCollectionSafe<EmployeeBenefit>("employee_benefits", undefined, undefined, user.role, syncErrors) : Promise.resolve(null),
    ]);

    if (canEmployees) {
      if (remoteEmployees && remoteEmployees.length > 0) {
        hydrated.employees = remoteEmployees
          .filter((e) => !(e as any).isDeleted)
          .map((e) => ({ ...e, emailLower: e.emailLower || normalizeEmail(e.email) }));
      }
    } else if (user.role !== "Administrator") {
      hydrated.employees = [];
    }

    if (canAttendance) {
      if (remoteAttendance && remoteAttendance.length > 0) {
        hydrated.attendance = remoteAttendance.filter((a) => !(a as any).isDeleted);
      }
    } else if (user.role !== "Administrator") {
      hydrated.attendance = [];
    }

    if (canLeaves) {
      if (remoteLeaves && remoteLeaves.length > 0) {
        hydrated.leaves = remoteLeaves.filter((l) => !(l as any).isDeleted);
      }
      if (remoteLeaveEntitlements) hydrated.leaveEntitlements = remoteLeaveEntitlements;
      if (remoteLeaveBalances) hydrated.leaveBalances = remoteLeaveBalances;
      if (remoteLeaveCarryOvers) hydrated.leaveCarryOvers = remoteLeaveCarryOvers;
      if (remoteLeaveAdjustments) hydrated.leaveAdjustments = remoteLeaveAdjustments;
      if (remoteLeaveAuditLogs) hydrated.leaveAuditLogs = remoteLeaveAuditLogs;
      if (remoteLeaveImportLogs) hydrated.leaveImportLogs = remoteLeaveImportLogs;
    } else if (user.role !== "Administrator") {
      hydrated.leaves = [];
      hydrated.leaveEntitlements = [];
      hydrated.leaveBalances = [];
      hydrated.leaveCarryOvers = [];
      hydrated.leaveAdjustments = [];
      hydrated.leaveAuditLogs = [];
      hydrated.leaveImportLogs = [];
    }

    if (canMedical) {
      if (remoteFamily) hydrated.familyMembers = remoteFamily;
      if (remoteMedical) hydrated.medicalExpenses = remoteMedical;
      if (remoteEmployeeBenefits) hydrated.employeeBenefits = remoteEmployeeBenefits;
    } else if (user.role !== "Administrator") {
      hydrated.familyMembers = [];
      hydrated.medicalExpenses = [];
      hydrated.employeeBenefits = [];
    }

    if (canTraining) {
      if (remoteTrainingRecords) hydrated.trainingRecords = remoteTrainingRecords;
      if (remotePerformanceEvaluations) hydrated.performanceEvaluations = remotePerformanceEvaluations;
    } else if (user.role !== "Administrator") {
      hydrated.trainingRecords = [];
      hydrated.performanceEvaluations = [];
    }

    if (canRequests) {
      if (remoteHRRequests) hydrated.hrRequests = remoteHRRequests;
    } else if (user.role !== "Administrator") {
      hydrated.hrRequests = [];
    }

    if (canDocuments) {
      if (remoteDriveAssocs) hydrated.driveAssociations = remoteDriveAssocs;
    } else if (user.role !== "Administrator") {
      hydrated.driveAssociations = [];
    }

    if (remoteNotifs) {
      const map = new Map<string, EmployeeNotification>();
      combinedNotifications.forEach((n) => map.set(n.id, n));
      remoteNotifs.forEach((n) => map.set(n.id, n));
      combinedNotifications = Array.from(map.values());
    }

    if (canUsers && remoteUsers && remoteUsers.length > 0) {
      hydrated.users = remoteUsers;
    } else if (!canUsers) {
      hydrated.users = [user];
    }

    if (canAuditLogs) {
      if (remoteLogs) hydrated.logs = remoteLogs;
    } else if (user.role !== "Administrator") {
      hydrated.logs = [];
    }

    if (canEmailLogs) {
      if (remoteEmailLogs) hydrated.emailLogs = remoteEmailLogs;
    } else if (user.role !== "Administrator") {
      hydrated.emailLogs = [];
    }

    if (canPayrollAny) {
      if (remoteStructures) hydrated.salaryStructures = remoteStructures;
      if (remotePayrollRecords) hydrated.payrollRecords = remotePayrollRecords.filter((p) => !(p as any).isDeleted);
      if (remotePayslips) hydrated.payslips = remotePayslips;
    } else if (user.role !== "Administrator") {
      hydrated.salaryStructures = [];
      hydrated.payrollRecords = [];
      hydrated.payslips = [];
    }

    if (canSalaryAdjustments) {
      if (remoteSalaryAdjustments) hydrated.salaryAdjustments = remoteSalaryAdjustments;
    } else if (user.role !== "Administrator") {
      hydrated.salaryAdjustments = [];
    }

    if (canPayrollDistLogs) {
      if (remoteDistributionLogs) hydrated.payslipDistributionLogs = remoteDistributionLogs;
    } else if (user.role !== "Administrator") {
      hydrated.payslipDistributionLogs = [];
    }

    if (canPayrollApprovals) {
      if (remoteApprovals) hydrated.payrollApprovals = remoteApprovals;
    } else if (user.role !== "Administrator") {
      hydrated.payrollApprovals = [];
    }

    if (canPayrollImportLogs) {
      if (remoteImportLogs) hydrated.payrollImportLogs = remoteImportLogs;
    } else if (user.role !== "Administrator") {
      hydrated.payrollImportLogs = [];
    }
  }

  hydrated.notifications = combinedNotifications.sort((a, b) =>
    (b.createdDate || "").localeCompare(a.createdDate || "")
  );

  return { hydrated, syncErrors };
}

export async function hydrateWorkspaceFromFirestore(user: User): Promise<Partial<AppState>> {
  const { hydrated } = await hydrateWorkspaceWithDiagnostics(user);
  return hydrated;
}

export async function retryMedicalSyncCollections(user: User): Promise<{
  familyMembers: FamilyMember[] | null;
  medicalExpenses: MedicalExpense[] | null;
  employeeBenefits: EmployeeBenefit[] | null;
  syncErrors: Record<string, string>;
}> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return { familyMembers: null, medicalExpenses: null, employeeBenefits: null, syncErrors: {} };
  }
  const syncErrors: Record<string, string> = {};
  const isEmployee = user.role === "Employee";
  const normEmail = normalizeEmail(user.email || "");

  if (isEmployee) {
    if (!user.employeeId) {
      return { familyMembers: [], medicalExpenses: [], employeeBenefits: [], syncErrors: {} };
    }
    const [familyMembers, medicalExpenses, employeeBenefits] = await Promise.all([
      fetchEmployeeScopedRecords<FamilyMember>("family_members", user.employeeId, normEmail, user.role, ["employeeEmail"], "family_members", true, syncErrors, user.id),
      fetchEmployeeScopedRecords<MedicalExpense>("medical_expenses", user.employeeId, normEmail, user.role, ["employeeEmail"], "medical_expenses", true, syncErrors, user.id),
      fetchEmployeeScopedRecords<EmployeeBenefit>("employee_benefits", user.employeeId, normEmail, user.role, ["employeeEmail"], "employee_benefits", true, syncErrors, user.id),
    ]);
    return { familyMembers, medicalExpenses, employeeBenefits, syncErrors };
  }

  const [familyMembers, medicalExpenses, employeeBenefits] = await Promise.all([
    fetchCollectionSafe<FamilyMember>("family_members", undefined, undefined, user.role, syncErrors),
    fetchCollectionSafe<MedicalExpense>("medical_expenses", undefined, undefined, user.role, syncErrors),
    fetchCollectionSafe<EmployeeBenefit>("employee_benefits", undefined, undefined, user.role, syncErrors),
  ]);
  return { familyMembers, medicalExpenses, employeeBenefits, syncErrors };
}

