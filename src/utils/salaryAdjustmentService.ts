import { doc, runTransaction } from "firebase/firestore";
import { db, auth, handleFirestoreError, OperationType } from "../firebase";
import { syncRecordToFirestore } from "../firebaseSync";
import { computeSalaryAdjustmentDelta } from "./validation";
import type {
  Employee,
  EmployeeNotification,
  EmployeeSalaryStructure,
  RolePermissions,
  SalaryAdjustmentApplicationStatus,
  SalaryAdjustmentApprovalStep,
  SalaryAdjustmentRequest,
  SalaryAdjustmentStatus,
  SalaryRevision,
  User,
} from "../types";

export function todayIsoDate(): string {
  return new Date().toISOString().split("T")[0];
}

export function nowIsoTimestamp(): string {
  return new Date().toISOString().replace("T", " ").substring(0, 19);
}

export function sanitizeFirestoreId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, "_");
}

export function canUserInitiateSalaryAdjustment(
  user: User | null | undefined,
  canCreateOrEdit: boolean
): boolean {
  if (!user) return false;
  if (user.role === "Employee" || user.role === "Auditor" || user.role === "Department Head") {
    return false;
  }
  return Boolean(user.role === "Administrator" || canCreateOrEdit);
}

export function canUserApproveSalaryAdjustment(
  user: User | null | undefined,
  canApprove: boolean,
  request?: SalaryAdjustmentRequest | null
): { allowed: boolean; reason?: string } {
  if (!user) {
    return { allowed: false, reason: "Authentication required." };
  }
  if (user.role === "Employee" || user.role === "Auditor" || user.role === "Department Head") {
    return { allowed: false, reason: "Your role is not authorized to approve salary adjustments." };
  }
  const hasRoleApprove = user.role === "Administrator" || canApprove;
  if (!hasRoleApprove) {
    return { allowed: false, reason: "Missing payroll approval permission." };
  }
  if (request && user.role !== "Administrator") {
    const approverEmail = (user.email || "").trim().toLowerCase();
    const requesterEmail = (request.requestedBy || "").trim().toLowerCase();
    const sameUid = Boolean(request.requestedByUid && request.requestedByUid === user.id);
    if ((approverEmail && requesterEmail && approverEmail === requesterEmail) || sameUid) {
      return {
        allowed: false,
        reason:
          "Separation of duties: the initiator who submitted this request cannot grant final approval unless an Administrator reviews it.",
      };
    }
  }
  return { allowed: true };
}

export function isSalaryAdjustmentDue(effectiveDate: string, referenceDate?: string): boolean {
  if (!effectiveDate) return false;
  const ref = referenceDate || todayIsoDate();
  return effectiveDate <= ref;
}

export function isEligibleForPayrollApproval(
  user: User | null | undefined,
  rolePermissions: RolePermissions[]
): boolean {
  if (!user) return false;
  if (user.role === "Administrator") return true;
  if (user.role === "Employee" || user.role === "Auditor" || user.role === "Department Head") {
    return false;
  }
  const cleanRole = sanitizeFirestoreId(user.role);
  const rp = rolePermissions.find((p) => p.roleId === user.role || p.id === cleanRole || p.id === user.role);
  const mod = rp?.modulePermissions?.payroll;
  if (!mod || !mod.enabled) return false;
  if (mod.submenus?.salary_adjustments === false) return false;
  if (typeof mod.submenuActions?.salary_adjustments?.approve === "boolean") {
    return mod.submenuActions.salary_adjustments.approve;
  }
  return Boolean(mod.actions?.approve);
}

// In-flight client lock to prevent double-click / concurrent duplicate approval executions
const inFlightAdjustmentOps = new Set<string>();

export interface SaveAdjustmentInput {
  id?: string;
  requestRefNo?: string;
  employee: Employee;
  departmentName: string;
  currentBasicSalary: number;
  proposedBasicSalary: number;
  adjustmentType: SalaryAdjustmentRequest["adjustmentType"];
  effectiveDate: string;
  reason: string;
  submitForApproval: boolean;
  existingRequest?: SalaryAdjustmentRequest | null;
  supportingDocuments?: SalaryAdjustmentRequest["supportingDocuments"];
  actor: User;
}

export async function saveSalaryAdjustmentRequest(
  input: SaveAdjustmentInput
): Promise<{
  ok: boolean;
  record?: SalaryAdjustmentRequest;
  error?: string;
}> {
  const now = nowIsoTimestamp();
  const existing = input.existingRequest;
  const targetId = existing?.id || input.id || `SALADJ_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const refNo =
    existing?.requestRefNo ||
    input.requestRefNo ||
    `SA-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;

  const targetStatus: SalaryAdjustmentStatus = input.submitForApproval
    ? "Pending Approval"
    : "Draft";

  const { salaryDifference, percentageChange } = computeSalaryAdjustmentDelta(
    input.currentBasicSalary,
    input.proposedBasicSalary
  );

  const history: SalaryAdjustmentApprovalStep[] = [...(existing?.approvalHistory || [])];
  history.push({
    action: input.submitForApproval ? "Submitted for Approval" : existing ? "Updated Draft" : "Created Draft",
    actor: input.actor.email,
    actorName: input.actor.fullName,
    actorRole: input.actor.role,
    timestamp: now,
    status: targetStatus,
    comments: input.submitForApproval
      ? `Submitted salary adjustment request for ${input.employee.fullName}.`
      : "Saved draft salary adjustment.",
  });

  const record: SalaryAdjustmentRequest = {
    id: targetId,
    requestRefNo: refNo,
    employeeId: input.employee.employeeId,
    employeeName: input.employee.fullName,
    employeeEmail: input.employee.email,
    departmentId: input.employee.departmentId,
    departmentName: input.departmentName || "General",
    position: input.employee.position,
    adjustmentType: input.adjustmentType,
    currentBasicSalary: input.currentBasicSalary,
    proposedBasicSalary: input.proposedBasicSalary,
    salaryDifference,
    percentageChange,
    effectiveDate: input.effectiveDate,
    reason: input.reason.trim(),
    status: targetStatus,
    applicationStatus: "Not Applicable",
    requestedBy: existing?.requestedBy || input.actor.email,
    requestedByName: existing?.requestedByName || input.actor.fullName,
    requestedByUid: existing?.requestedByUid || auth.currentUser?.uid || input.actor.id,
    requestedDate: existing?.requestedDate || now,
    submittedDate: input.submitForApproval ? now : existing?.submittedDate,
    supportingDocuments: input.supportingDocuments || existing?.supportingDocuments || [],
    approvalHistory: history,
    processingError: null,
    updatedBy: input.actor.email,
    updatedDate: now,
  };

  if (auth.currentUser) {
    const syncRes = await syncRecordToFirestore("salary_adjustments", record.id, record);
    if (!syncRes.ok) {
      return {
        ok: false,
        error: syncRes.error || "Failed to save salary adjustment request to cloud database.",
      };
    }
  }

  return { ok: true, record };
}

export interface ExecuteAdjustmentDecisionInput {
  adjustment: SalaryAdjustmentRequest;
  decision: "Approved" | "Rejected" | "Cancelled";
  comments: string;
  actor: User;
  existingStructure?: EmployeeSalaryStructure | null;
  referenceDate?: string;
}

export interface ExecuteAdjustmentDecisionResult {
  ok: boolean;
  alreadyProcessed?: boolean;
  adjustment?: SalaryAdjustmentRequest;
  updatedStructure?: EmployeeSalaryStructure;
  createdNotification?: EmployeeNotification;
  error?: string;
}

function buildUpdatedSalaryStructure(
  existingStruct: EmployeeSalaryStructure | null | undefined,
  adj: SalaryAdjustmentRequest,
  approver: User,
  approvalDate: string,
  processingDate: string,
  revisionId: string
): EmployeeSalaryStructure {
  const previousBasic = existingStruct?.basicSalary ?? adj.currentBasicSalary;
  const newBasic = adj.proposedBasicSalary;
  const { salaryDifference, percentageChange } = computeSalaryAdjustmentDelta(previousBasic, newBasic);

  const newRevision: SalaryRevision = {
    id: revisionId,
    basicSalary: newBasic,
    positionAllowance: existingStruct?.positionAllowance ?? 0,
    effectiveDate: adj.effectiveDate,
    reason: `${adj.adjustmentType}: ${adj.reason}`,
    updatedBy: approver.email,
    updatedDate: processingDate,
    adjustmentRequestId: adj.id,
    adjustmentType: adj.adjustmentType,
    previousBasicSalary: previousBasic,
    newBasicSalary: newBasic,
    salaryDifference,
    percentageChange,
    approvedBy: approver.fullName || approver.email,
    approvalDate,
    processingDate,
    appliedBy: approver.email,
    status: "Applied",
  };

  const existingHistory = existingStruct?.revisionHistory || [];
  const dedupedHistory = existingHistory.some((r) => r.id === revisionId || r.adjustmentRequestId === adj.id)
    ? existingHistory
    : [newRevision, ...existingHistory];

  return {
    id: existingStruct?.id || `SS_${sanitizeFirestoreId(adj.employeeId)}`,
    employeeId: adj.employeeId,
    basicSalary: newBasic,
    salaryGrade: existingStruct?.salaryGrade || "",
    positionAllowance: existingStruct?.positionAllowance ?? 0,
    transportAllowance: existingStruct?.transportAllowance ?? 0,
    housingAllowance: existingStruct?.housingAllowance ?? 0,
    responsibilityAllowance: existingStruct?.responsibilityAllowance ?? 0,
    telephoneAllowance: existingStruct?.telephoneAllowance ?? 0,
    overtimeAmount: existingStruct?.overtimeAmount ?? 0,
    otherEarnings: existingStruct?.otherEarnings ?? 0,
    recurringDeductions: existingStruct?.recurringDeductions || {},
    isPensionEligible: existingStruct?.isPensionEligible ?? true,
    effectiveDate: adj.effectiveDate,
    updatedBy: approver.email,
    updatedDate: processingDate,
    revisionHistory: dedupedHistory,
  };
}

function buildApprovedSalaryNotification(
  adj: SalaryAdjustmentRequest,
  approver: User,
  createdDate: string
): EmployeeNotification {
  const notifId = `NOTIF_SALADJ_${sanitizeFirestoreId(adj.id)}`;
  return {
    id: notifId,
    category: "personal",
    recipientEmployeeId: adj.employeeId,
    recipientEmail: adj.employeeEmail || undefined,
    title: "Salary Adjustment Approved",
    message: `Your salary adjustment (${adj.adjustmentType}, Ref: ${adj.requestRefNo}, Effective Date: ${adj.effectiveDate}) has been approved and applied to your official salary record. Open Payslip to view your updated salary details.`,
    module: "payroll_payslips",
    relatedRecordId: adj.id,
    isRead: false,
    readByUserIds: [],
    createdBy: approver.email,
    createdDate,
  };
}

export async function executeSalaryAdjustmentDecision(
  input: ExecuteAdjustmentDecisionInput
): Promise<ExecuteAdjustmentDecisionResult> {
  const { adjustment, decision, comments, actor, existingStructure, referenceDate } = input;

  if (inFlightAdjustmentOps.has(adjustment.id)) {
    return {
      ok: false,
      error: "This salary adjustment is already being processed. Please wait.",
    };
  }

  if (decision === "Approved") {
    const authz = canUserApproveSalaryAdjustment(actor, true, adjustment);
    if (!authz.allowed) {
      return { ok: false, error: authz.reason };
    }
  }

  if (decision === "Rejected" && (!comments || !comments.trim())) {
    return { ok: false, error: "Please enter a rejection reason." };
  }

  // Never re-apply an already approved & applied request
  if (
    adjustment.status === "Approved" &&
    adjustment.applicationStatus === "Applied" &&
    decision === "Approved"
  ) {
    return {
      ok: true,
      alreadyProcessed: true,
      adjustment,
    };
  }

  if (
    (adjustment.status === "Rejected" || adjustment.status === "Cancelled") &&
    decision === "Approved"
  ) {
    return {
      ok: false,
      error: `Cannot approve a request that is already ${adjustment.status}.`,
    };
  }

  const now = nowIsoTimestamp();
  const isRetryOfApproved =
    adjustment.status === "Approved" &&
    (adjustment.applicationStatus === "Scheduled" || adjustment.applicationStatus === "Failed");

  inFlightAdjustmentOps.add(adjustment.id);

  try {
    // Rejection or Cancellation branch — NEVER touches EmployeeSalaryStructure
    if (decision === "Rejected" || decision === "Cancelled") {
      const updatedAdj: SalaryAdjustmentRequest = {
        ...adjustment,
        status: decision,
        applicationStatus: "Not Applicable",
        rejectedBy: decision === "Rejected" ? actor.email : adjustment.rejectedBy,
        rejectedByName: decision === "Rejected" ? actor.fullName : adjustment.rejectedByName,
        rejectedDate: decision === "Rejected" ? now : adjustment.rejectedDate,
        rejectionReason: decision === "Rejected" ? comments.trim() : adjustment.rejectionReason,
        approvalComments: comments.trim() || adjustment.approvalComments,
        processingError: null,
        approvalHistory: [
          ...(adjustment.approvalHistory || []),
          {
            action: decision === "Rejected" ? "Rejected" : "Cancelled",
            actor: actor.email,
            actorName: actor.fullName,
            actorRole: actor.role,
            timestamp: now,
            status: decision,
            comments: comments.trim() || `Request ${decision.toLowerCase()}.`,
          },
        ],
        updatedBy: actor.email,
        updatedDate: now,
      };

      if (auth.currentUser) {
        const syncRes = await syncRecordToFirestore("salary_adjustments", updatedAdj.id, updatedAdj);
        if (!syncRes.ok) {
          return {
            ok: false,
            error: syncRes.error || `Failed to update request status to ${decision}.`,
          };
        }
      }

      return { ok: true, adjustment: updatedAdj };
    }

    // Approval branch
    const approvalTimestamp = isRetryOfApproved ? adjustment.approvalDate || now : now;
    const dueNow = isSalaryAdjustmentDue(adjustment.effectiveDate, referenceDate);

    // Future-dated effective date: Approve now as Scheduled without changing official salary yet
    if (!dueNow) {
      const scheduledAdj: SalaryAdjustmentRequest = {
        ...adjustment,
        status: "Approved",
        applicationStatus: "Scheduled",
        approvedBy: adjustment.approvedBy || actor.email,
        approvedByName: adjustment.approvedByName || actor.fullName,
        approvedByUid: adjustment.approvedByUid || auth.currentUser?.uid || actor.id,
        approvalDate: approvalTimestamp,
        approvalComments: comments.trim() || adjustment.approvalComments,
        processingError: null,
        approvalHistory: [
          ...(adjustment.approvalHistory || []),
          {
            action: "Approved (Scheduled for Effective Date)",
            actor: actor.email,
            actorName: actor.fullName,
            actorRole: actor.role,
            timestamp: now,
            status: "Approved",
            comments: `Approved for future effective date (${adjustment.effectiveDate}). Official salary will update automatically when effective date arrives.`,
          },
        ],
        updatedBy: actor.email,
        updatedDate: now,
      };

      if (auth.currentUser) {
        const syncRes = await syncRecordToFirestore("salary_adjustments", scheduledAdj.id, scheduledAdj);
        if (!syncRes.ok) {
          return { ok: false, error: syncRes.error || "Failed to schedule approved adjustment." };
        }
      }

      return { ok: true, adjustment: scheduledAdj };
    }

    // Effective date is due: Atomic transaction across salary_adjustments + employee_salary_structures + notifications
    const cleanAdjId = sanitizeFirestoreId(adjustment.id);
    const cleanStructId = sanitizeFirestoreId(existingStructure?.id || `SS_${adjustment.employeeId}`);
    const revisionId = `REV_SA_${cleanAdjId}`;
    const notificationObj = buildApprovedSalaryNotification(adjustment, actor, now);
    const cleanNotifId = sanitizeFirestoreId(notificationObj.id);

    if (!auth.currentUser) {
      // Offline / unit-test deterministic transaction fallback
      const updatedStruct = buildUpdatedSalaryStructure(
        existingStructure,
        adjustment,
        actor,
        approvalTimestamp,
        now,
        revisionId
      );
      const appliedAdj: SalaryAdjustmentRequest = {
        ...adjustment,
        status: "Approved",
        applicationStatus: "Applied",
        approvedBy: adjustment.approvedBy || actor.email,
        approvedByName: adjustment.approvedByName || actor.fullName,
        approvedByUid: adjustment.approvedByUid || actor.id,
        approvalDate: approvalTimestamp,
        approvalComments: comments.trim() || adjustment.approvalComments,
        appliedDate: now,
        salaryRevisionId: revisionId,
        notificationId: notificationObj.id,
        processingError: null,
        approvalHistory: [
          ...(adjustment.approvalHistory || []),
          {
            action: isRetryOfApproved ? "Retry Applied Official Salary" : "Final Approved & Applied",
            actor: actor.email,
            actorName: actor.fullName,
            actorRole: actor.role,
            timestamp: now,
            status: "Approved",
            comments:
              comments.trim() ||
              `Final approval granted. Official salary updated and Payslip notification queued.`,
          },
        ],
        updatedBy: actor.email,
        updatedDate: now,
      };

      return {
        ok: true,
        adjustment: appliedAdj,
        updatedStructure: updatedStruct,
        createdNotification: notificationObj,
      };
    }

    // Live Cloud Firestore atomic transaction
    const adjRef = doc(db, "salary_adjustments", cleanAdjId);
    const structRef = doc(db, "employee_salary_structures", cleanStructId);
    const notifRef = doc(db, "notifications", cleanNotifId);

    const txResult = await runTransaction(db, async (tx) => {
      // All reads MUST precede writes inside runTransaction
      const [adjSnap, structSnap, notifSnap] = await Promise.all([
        tx.get(adjRef),
        tx.get(structRef),
        tx.get(notifRef),
      ]);

      const liveAdj = (adjSnap.exists() ? adjSnap.data() : adjustment) as SalaryAdjustmentRequest;

      if (liveAdj.status === "Approved" && liveAdj.applicationStatus === "Applied") {
        return {
          alreadyProcessed: true,
          appliedAdj: liveAdj,
          updatedStruct: structSnap.exists()
            ? (structSnap.data() as EmployeeSalaryStructure)
            : existingStructure || undefined,
          createdNotification: notifSnap.exists()
            ? (notifSnap.data() as EmployeeNotification)
            : undefined,
        };
      }

      if (liveAdj.status === "Rejected" || liveAdj.status === "Cancelled") {
        throw new Error(`Adjustment ${liveAdj.requestRefNo} is already ${liveAdj.status}.`);
      }

      const liveStruct = structSnap.exists()
        ? (structSnap.data() as EmployeeSalaryStructure)
        : existingStructure;

      const updatedStruct = buildUpdatedSalaryStructure(
        liveStruct,
        liveAdj,
        actor,
        approvalTimestamp,
        now,
        revisionId
      );

      const appliedAdj: SalaryAdjustmentRequest = {
        ...liveAdj,
        status: "Approved",
        applicationStatus: "Applied",
        approvedBy: liveAdj.approvedBy || actor.email,
        approvedByName: liveAdj.approvedByName || actor.fullName,
        approvedByUid: liveAdj.approvedByUid || auth.currentUser?.uid || actor.id,
        approvalDate: approvalTimestamp,
        approvalComments: comments.trim() || liveAdj.approvalComments,
        appliedDate: now,
        salaryRevisionId: revisionId,
        notificationId: notificationObj.id,
        processingError: null,
        approvalHistory: [
          ...(liveAdj.approvalHistory || []),
          {
            action: isRetryOfApproved ? "Retry Applied Official Salary" : "Final Approved & Applied",
            actor: actor.email,
            actorName: actor.fullName,
            actorRole: actor.role,
            timestamp: now,
            status: "Approved",
            comments:
              comments.trim() ||
              `Final approval granted. Official salary updated and Payslip notification delivered.`,
          },
        ],
        updatedBy: actor.email,
        updatedDate: now,
      };

      const sanitize = <T>(val: T): T =>
        JSON.parse(JSON.stringify(val, (_, v) => (v === undefined ? null : v)));

      tx.set(structRef, sanitize(updatedStruct));
      tx.set(adjRef, sanitize(appliedAdj));

      let createdNotif: EmployeeNotification | undefined;
      if (!notifSnap.exists()) {
        createdNotif = notificationObj;
        tx.set(notifRef, sanitize(notificationObj));
      }

      return {
        alreadyProcessed: false,
        appliedAdj,
        updatedStruct,
        createdNotification: createdNotif,
      };
    });

    return {
      ok: true,
      alreadyProcessed: txResult.alreadyProcessed,
      adjustment: txResult.appliedAdj,
      updatedStructure: txResult.updatedStruct,
      createdNotification: txResult.createdNotification,
    };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, `salary_adjustments/${adjustment.id}`);
    const message = err?.message || "Failed to apply salary adjustment transaction.";

    // Record failure cleanly on Approved adjustment so Retry can resume without duplicates
    if (isRetryOfApproved || decision === "Approved") {
      const failedAdj: SalaryAdjustmentRequest = {
        ...adjustment,
        status: adjustment.status === "Approved" ? "Approved" : "Approved",
        applicationStatus: "Failed" as SalaryAdjustmentApplicationStatus,
        approvedBy: adjustment.approvedBy || actor.email,
        approvedByName: adjustment.approvedByName || actor.fullName,
        approvedByUid: adjustment.approvedByUid || auth.currentUser?.uid || actor.id,
        approvalDate: adjustment.approvalDate || now,
        approvalComments: comments.trim() || adjustment.approvalComments,
        processingError: message,
        updatedBy: actor.email,
        updatedDate: now,
      };
      if (auth.currentUser) {
        await syncRecordToFirestore("salary_adjustments", failedAdj.id, failedAdj).catch(() => {});
      }
      return {
        ok: false,
        adjustment: failedAdj,
        error: message,
      };
    }

    return { ok: false, error: message };
  } finally {
    inFlightAdjustmentOps.delete(adjustment.id);
  }
}

export async function processDueScheduledAdjustments(input: {
  adjustments: SalaryAdjustmentRequest[];
  salaryStructures: EmployeeSalaryStructure[];
  actor: User;
  referenceDate?: string;
}): Promise<{
  appliedCount: number;
  failedCount: number;
  results: ExecuteAdjustmentDecisionResult[];
}> {
  const refDate = input.referenceDate || todayIsoDate();
  const dueItems = input.adjustments.filter(
    (adj) =>
      adj.status === "Approved" &&
      adj.applicationStatus === "Scheduled" &&
      isSalaryAdjustmentDue(adj.effectiveDate, refDate)
  );

  let appliedCount = 0;
  let failedCount = 0;
  const results: ExecuteAdjustmentDecisionResult[] = [];

  // Process sequentially so multiple adjustments on the same employee compose cleanly
  const structureMap = new Map<string, EmployeeSalaryStructure>();
  input.salaryStructures.forEach((s) => structureMap.set(s.employeeId, s));

  for (const adj of dueItems) {
    const existingStruct = structureMap.get(adj.employeeId);
    const res = await executeSalaryAdjustmentDecision({
      adjustment: adj,
      decision: "Approved",
      comments: adj.approvalComments || "Automatic effective-date application.",
      actor: input.actor,
      existingStructure: existingStruct,
      referenceDate: refDate,
    });
    results.push(res);
    if (res.ok && !res.alreadyProcessed) {
      appliedCount++;
      if (res.updatedStructure) {
        structureMap.set(adj.employeeId, res.updatedStructure);
      }
    } else if (!res.ok) {
      failedCount++;
    }
  }

  return { appliedCount, failedCount, results };
}
