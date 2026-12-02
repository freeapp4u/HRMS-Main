import type {
  Department,
  Employee,
  EmployeeLeaveBalance,
  LeaveBalanceAdjustment,
  LeaveCarryOverRecord,
  LeaveEntitlement,
  LeaveReconciliationIssue,
  LeaveRecord,
  LeaveTypeConfig,
  YearEndProcessingRecord,
} from "../types";
import { sanitizeEmployeeDocId } from "./validation";

const DAY_MAP: { [key: number]: string } = {
  0: "Sun",
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
};

function parseIsoDateUtc(dateStr: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  const [y, m, d] = dateStr.trim().split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function formatUtcIsoDate(dt: Date): string {
  return dt.toISOString().split("T")[0];
}

export function inferLeaveYear(
  record: Pick<LeaveRecord, "leaveYear" | "startDate">
): string {
  if (record.leaveYear && String(record.leaveYear).trim()) {
    return String(record.leaveYear).trim();
  }
  if (record.startDate && /^\d{4}/.test(record.startDate)) {
    return record.startDate.slice(0, 4);
  }
  return String(new Date().getUTCFullYear());
}

export function generateLeaveReferenceNumber(
  leaveYear: string,
  existingLeaves: LeaveRecord[]
): string {
  const cleanYear = (leaveYear || String(new Date().getUTCFullYear())).replace(/[^0-9A-Za-z]/g, "");
  const prefix = `LVR-${cleanYear}-`;
  let maxSeq = 0;
  existingLeaves.forEach((l) => {
    if (l.leaveRefNo && l.leaveRefNo.startsWith(prefix)) {
      const tail = Number(l.leaveRefNo.slice(prefix.length));
      if (!Number.isNaN(tail) && tail > maxSeq) maxSeq = tail;
    }
  });
  const nextSeq = Math.max(maxSeq + 1, existingLeaves.length + 1);
  return `${prefix}${String(nextSeq).padStart(4, "0")}`;
}

/**
 * Calculates working days count between startDate and endDate (inclusive),
 * excluding configured non-working days and registered public holidays.
 * Uses UTC date arithmetic to prevent local timezone off-by-one shifts.
 */
export function calculateWorkingDaysCount(
  startDateStr: string,
  endDateStr: string,
  holidays: string[],
  workingDaysConfig: string[] = ["Mon", "Tue", "Wed", "Thu", "Fri"],
  isHalfDay: boolean = false
): number {
  const start = parseIsoDateUtc(startDateStr);
  const end = parseIsoDateUtc(endDateStr);
  if (!start || !end || start > end) return 0;

  const holidaySet = new Set(
    holidays
      .map((h) => {
        const parsed = parseIsoDateUtc(h);
        if (parsed) return formatUtcIsoDate(parsed);
        const dt = new Date(h);
        return Number.isNaN(dt.getTime()) ? h.trim() : dt.toISOString().split("T")[0];
      })
      .filter(Boolean)
  );
  const workingDaysSet = new Set(workingDaysConfig);

  let count = 0;
  const current = new Date(start.getTime());
  while (current <= end) {
    const dayOfWeekStr = DAY_MAP[current.getUTCDay()];
    const formattedDate = formatUtcIsoDate(current);
    if (workingDaysSet.has(dayOfWeekStr) && !holidaySet.has(formattedDate)) {
      count++;
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }

  if (isHalfDay) {
    return count > 0 ? 0.5 : 0;
  }

  return count;
}

export function findOverlappingLeaves(
  employeeId: string,
  startDateStr: string,
  endDateStr: string,
  leaveRecords: LeaveRecord[],
  ignoreLeaveId?: string
): LeaveRecord[] {
  const start = parseIsoDateUtc(startDateStr);
  const end = parseIsoDateUtc(endDateStr);
  if (!employeeId || !start || !end || start > end) return [];

  return leaveRecords.filter((r) => {
    if (r.isDeleted) return false;
    if (r.employeeId !== employeeId) return false;
    if (r.status === "Cancelled" || r.approvalStatus === "Rejected") return false;
    if (ignoreLeaveId && r.id === ignoreLeaveId) return false;
    const recStart = parseIsoDateUtc(r.startDate);
    const recEnd = parseIsoDateUtc(r.endDate);
    if (!recStart || !recEnd) return false;
    return start <= recEnd && end >= recStart;
  });
}

/**
 * Checks if a proposed leave record overlaps with any existing active/completed leave records
 * for the same employee.
 */
export function checkLeaveOverlap(
  employeeId: string,
  startDateStr: string,
  endDateStr: string,
  leaveRecords: LeaveRecord[],
  ignoreLeaveId?: string
): boolean {
  return (
    findOverlappingLeaves(
      employeeId,
      startDateStr,
      endDateStr,
      leaveRecords,
      ignoreLeaveId
    ).length > 0
  );
}

export interface CalculateBalanceOptions {
  employee?: Employee;
  departmentName?: string;
  leaveEntitlements?: LeaveEntitlement[];
  leaveCarryOvers?: LeaveCarryOverRecord[];
  leaveAdjustments?: LeaveBalanceAdjustment[];
  yearEndRecords?: YearEndProcessingRecord[];
  referenceDate?: string; // YYYY-MM-DD override for deterministic expiry checks
}

export function computeCarryOverExpirationDate(
  destinationLeaveYear: string,
  expirationPeriodMonths: number
): string | undefined {
  if (!expirationPeriodMonths || expirationPeriodMonths <= 0) return undefined;
  const yearNum = Number(destinationLeaveYear);
  if (Number.isNaN(yearNum)) return undefined;
  // Last calendar day of `expirationPeriodMonths` into destinationLeaveYear (e.g., 6 -> YYYY-06-30, 12 -> YYYY-12-31)
  const expDate = new Date(Date.UTC(yearNum, expirationPeriodMonths, 0));
  return formatUtcIsoDate(expDate);
}

/**
 * Unified Leave Balance Calculation (used identically across HR Leave Management, Dashboard, and Employee Self-Service):
 *
 * Total Available Leave = Opening Balance + Annual Leave Entitlement + Approved Carry-Over + Additional Leave Credits
 * Remaining Leave Balance = Total Available Leave - Leave Taken - Leave Adjustments
 */
export function calculateEmployeeLeaveBalance(
  employeeId: string,
  leaveTypeConfig: LeaveTypeConfig,
  leaveYear: string,
  leaveRecords: LeaveRecord[],
  manualCarriedForward: number = 0,
  manualAdjustments: number = 0,
  options?: CalculateBalanceOptions
): EmployeeLeaveBalance {
  const entitlementRec = options?.leaveEntitlements?.find(
    (ent) =>
      ent.employeeId === employeeId &&
      ent.leaveYear === leaveYear &&
      (ent.leaveTypeId === leaveTypeConfig.id ||
        ent.leaveTypeName.toLowerCase() === leaveTypeConfig.name.toLowerCase())
  );

  const openingBalance = entitlementRec ? Number(entitlementRec.openingBalance || 0) : 0;
  const annualEntitlement = entitlementRec
    ? Number(entitlementRec.annualEntitlement ?? leaveTypeConfig.annualEntitlement ?? 0)
    : Number(leaveTypeConfig.annualEntitlement || 0);

  // 1. Approved Carry-Over records for this employee, leave type, and destination year
  const matchingCarryOvers = (options?.leaveCarryOvers || []).filter(
    (co) =>
      co.employeeId === employeeId &&
      co.destinationLeaveYear === leaveYear &&
      co.status !== "Cancelled" &&
      (co.leaveTypeId === leaveTypeConfig.id ||
        co.leaveTypeName.toLowerCase() === leaveTypeConfig.name.toLowerCase())
  );

  let rawCarryOver = 0;
  let sourceLeaveYear: string | undefined;
  let carryOverExpDate: string | undefined;

  if (matchingCarryOvers.length > 0) {
    rawCarryOver = matchingCarryOvers.reduce((sum, co) => sum + Number(co.carryOverAmount || 0), 0);
    sourceLeaveYear = matchingCarryOvers[0].sourceLeaveYear;
    carryOverExpDate = matchingCarryOvers.find((c) => c.expirationDate)?.expirationDate;
  } else if (manualCarriedForward > 0) {
    rawCarryOver = manualCarriedForward;
  } else if (options?.yearEndRecords && options.yearEndRecords.length > 0) {
    const ye = options.yearEndRecords.find((y) => y.toYear === leaveYear);
    const det = ye?.details.find(
      (d) =>
        d.employeeId === employeeId &&
        d.leaveType.toLowerCase() === leaveTypeConfig.name.toLowerCase()
    );
    if (det) {
      rawCarryOver = Number(det.eligibleCarryForward || 0);
      sourceLeaveYear = ye?.fromYear;
    }
  }

  // 2. Adjustments ledger for this employee, leave type, and leave year
  const matchingAdjustments = (options?.leaveAdjustments || []).filter(
    (adj) =>
      adj.employeeId === employeeId &&
      adj.leaveYear === leaveYear &&
      (adj.leaveTypeId === leaveTypeConfig.id ||
        adj.leaveTypeName.toLowerCase() === leaveTypeConfig.name.toLowerCase())
  );

  let additionalCredits = 0;
  let debitOrForfeitureAdjustments = 0;
  let adjustmentCarryOver = 0;
  let explicitExpiryAdjustments = 0;

  if (matchingAdjustments.length > 0) {
    matchingAdjustments.forEach((adj) => {
      const amt = Number(adj.amount || 0);
      switch (adj.adjustmentType) {
        case "Credit":
          additionalCredits += Math.abs(amt);
          break;
        case "Debit":
          debitOrForfeitureAdjustments += Math.abs(amt);
          break;
        case "Expiry / Forfeiture":
        case "Expiration":
          debitOrForfeitureAdjustments += Math.abs(amt);
          explicitExpiryAdjustments += Math.abs(amt);
          break;
        case "Carry-Over":
        case "Year-End Carry Forward":
          adjustmentCarryOver += amt;
          break;
        case "Correction":
        case "Manual Adjustment":
        default:
          if (amt >= 0) additionalCredits += amt;
          else debitOrForfeitureAdjustments += Math.abs(amt);
          break;
      }
    });
  } else if (manualAdjustments !== 0) {
    if (manualAdjustments >= 0) additionalCredits += manualAdjustments;
    else debitOrForfeitureAdjustments += Math.abs(manualAdjustments);
  }

  const combinedCarryOver = rawCarryOver + adjustmentCarryOver;
  const carriedForwardBalance = leaveTypeConfig.carryForwardEligible
    ? Math.max(0, Math.min(combinedCarryOver, leaveTypeConfig.maxCarryForwardDays || combinedCarryOver))
    : 0;
  const openingIncludesCarryOver = Boolean(entitlementRec?.openingIncludesCarryOver);

  // 3. Leave Taken from transaction records (non-deleted, non-cancelled, non-rejected) + verified historical import offset
  const recordedLeaveUtilized = leaveRecords
    .filter(
      (r) =>
        !r.isDeleted &&
        r.employeeId === employeeId &&
        r.leaveType.toLowerCase() === leaveTypeConfig.name.toLowerCase() &&
        r.status !== "Cancelled" &&
        r.approvalStatus !== "Rejected" &&
        inferLeaveYear(r) === leaveYear
    )
    .reduce((sum, r) => sum + Number(r.daysCount || 0), 0);
  const importedHistoricalTaken = Number(entitlementRec?.importedLeaveTaken || 0);
  const leaveUtilized = Number((recordedLeaveUtilized + importedHistoricalTaken).toFixed(2));

  // 4. Policy expiration on unused carry-over
  let policyExpired = 0;
  let upcomingExpiringDays = 0;
  const expirationDate =
    carryOverExpDate ||
    (carriedForwardBalance > 0
      ? computeCarryOverExpirationDate(leaveYear, leaveTypeConfig.expirationPeriodMonths)
      : undefined);

  const isCsvImported = entitlementRec?.source === "CSV Import";
  const unusedCarryOver = Math.max(0, carriedForwardBalance - leaveUtilized);
  if (expirationDate && carriedForwardBalance > 0) {
    const refIso = options?.referenceDate || formatUtcIsoDate(new Date());
    if (refIso > expirationDate && explicitExpiryAdjustments === 0) {
      policyExpired = isCsvImported ? 0 : unusedCarryOver;
    } else if (explicitExpiryAdjustments === 0) {
      upcomingExpiringDays = unusedCarryOver;
    }
  }

  const expiredLeave = Number((explicitExpiryAdjustments + policyExpired).toFixed(2));
  const leaveAdjustments = Number((debitOrForfeitureAdjustments + policyExpired).toFixed(2));
  const effectiveCarryOverContribution = openingIncludesCarryOver ? 0 : carriedForwardBalance;
  const totalAvailableLeave = Number(
    (openingBalance + annualEntitlement + effectiveCarryOverContribution + additionalCredits).toFixed(2)
  );
  const remainingBalance = Number(
    (totalAvailableLeave - leaveUtilized - leaveAdjustments).toFixed(2)
  );
  const carryOverRemaining = Number(
    Math.max(0, carriedForwardBalance - leaveUtilized - expiredLeave).toFixed(2)
  );

  return {
    id: `BAL_${sanitizeEmployeeDocId(employeeId)}_${leaveTypeConfig.id}_${leaveYear}`,
    employeeId,
    employeeName: options?.employee?.fullName,
    employeeEmail: options?.employee?.email,
    departmentId: options?.employee?.departmentId,
    departmentName: options?.departmentName,
    ownerUid: options?.employee?.uid || undefined,
    leaveTypeId: leaveTypeConfig.id,
    leaveTypeName: leaveTypeConfig.name,
    leaveYear,
    openingBalance: Number(openingBalance.toFixed(2)),
    openingIncludesCarryOver,
    annualEntitlement: Number(annualEntitlement.toFixed(2)),
    carriedForwardBalance: Number(carriedForwardBalance.toFixed(2)),
    additionalCredits: Number(additionalCredits.toFixed(2)),
    totalAvailableLeave,
    leaveUtilized,
    leaveAdjustments,
    expiredLeave,
    remainingBalance,
    sourceLeaveYear: sourceLeaveYear || (carriedForwardBalance > 0 ? String(Number(leaveYear) - 1) : undefined),
    expirationDate,
    carryOverRemaining,
    upcomingExpiringDays: Number(upcomingExpiringDays.toFixed(2)),
    importBatchId: entitlementRec?.importBatchId,
    lastUpdated: new Date().toISOString().replace("T", " ").substring(0, 19),
  };
}

export function computeAllEmployeeLeaveBalances(params: {
  employees: Employee[];
  departments: Department[];
  leaveTypes: LeaveTypeConfig[];
  leaveYear: string;
  leaves: LeaveRecord[];
  leaveEntitlements?: LeaveEntitlement[];
  leaveCarryOvers?: LeaveCarryOverRecord[];
  leaveAdjustments?: LeaveBalanceAdjustment[];
  yearEndRecords?: YearEndProcessingRecord[];
  referenceDate?: string;
}): EmployeeLeaveBalance[] {
  const results: EmployeeLeaveBalance[] = [];
  const activeEmps = params.employees.filter((e) => !e.isDeleted && e.status === "Active");
  const activeTypes = params.leaveTypes.filter((t) => t.status === "Active");

  activeEmps.forEach((emp) => {
    const deptName =
      params.departments.find((d) => d.id === emp.departmentId)?.name || emp.departmentId;
    activeTypes.forEach((lt) => {
      results.push(
        calculateEmployeeLeaveBalance(emp.employeeId, lt, params.leaveYear, params.leaves, 0, 0, {
          employee: emp,
          departmentName: deptName,
          leaveEntitlements: params.leaveEntitlements,
          leaveCarryOvers: params.leaveCarryOvers,
          leaveAdjustments: params.leaveAdjustments,
          yearEndRecords: params.yearEndRecords,
          referenceDate: params.referenceDate,
        })
      );
    });
  });

  return results;
}

export interface CarryOverCandidate {
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  departmentId: string;
  departmentName: string;
  leaveTypeId: string;
  leaveTypeName: string;
  sourceLeaveYear: string;
  destinationLeaveYear: string;
  previousTotalAvailable: number;
  previousUtilized: number;
  unusedPreviousBalance: number;
  carryForwardEligible: boolean;
  maxPolicyLimit: number;
  eligibleCarryOver: number;
  expiredAmount: number;
  expirationDate?: string;
  alreadyRecorded: boolean;
  existingCarryOverRecord?: LeaveCarryOverRecord;
}

export function computeCarryOverEligibility(params: {
  employees: Employee[];
  departments: Department[];
  leaveTypes: LeaveTypeConfig[];
  sourceLeaveYear: string;
  destinationLeaveYear: string;
  leaves: LeaveRecord[];
  leaveEntitlements?: LeaveEntitlement[];
  leaveCarryOvers?: LeaveCarryOverRecord[];
  leaveAdjustments?: LeaveBalanceAdjustment[];
  yearEndRecords?: YearEndProcessingRecord[];
}): CarryOverCandidate[] {
  const candidates: CarryOverCandidate[] = [];
  const activeEmps = params.employees.filter((e) => !e.isDeleted && e.status === "Active");
  const activeTypes = params.leaveTypes.filter((t) => t.status === "Active");

  activeEmps.forEach((emp) => {
    const deptName =
      params.departments.find((d) => d.id === emp.departmentId)?.name || emp.departmentId;
    activeTypes.forEach((lt) => {
      const prevBal = calculateEmployeeLeaveBalance(
        emp.employeeId,
        lt,
        params.sourceLeaveYear,
        params.leaves,
        0,
        0,
        {
          employee: emp,
          departmentName: deptName,
          leaveEntitlements: params.leaveEntitlements,
          leaveCarryOvers: params.leaveCarryOvers,
          leaveAdjustments: params.leaveAdjustments,
          yearEndRecords: params.yearEndRecords,
          referenceDate: `${params.sourceLeaveYear}-12-31`,
        }
      );

      const unused = Math.max(0, prevBal.remainingBalance);
      const maxCap = lt.carryForwardEligible ? Number(lt.maxCarryForwardDays || 0) : 0;
      const eligible = lt.carryForwardEligible ? Math.min(unused, maxCap) : 0;
      const expired = Math.max(0, Number((unused - eligible).toFixed(2)));
      const existingRec = (params.leaveCarryOvers || []).find(
        (co) =>
          co.employeeId === emp.employeeId &&
          co.sourceLeaveYear === params.sourceLeaveYear &&
          co.destinationLeaveYear === params.destinationLeaveYear &&
          co.status !== "Cancelled" &&
          (co.leaveTypeId === lt.id || co.leaveTypeName.toLowerCase() === lt.name.toLowerCase())
      );

      candidates.push({
        employeeId: emp.employeeId,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        departmentId: emp.departmentId,
        departmentName: deptName,
        leaveTypeId: lt.id,
        leaveTypeName: lt.name,
        sourceLeaveYear: params.sourceLeaveYear,
        destinationLeaveYear: params.destinationLeaveYear,
        previousTotalAvailable: prevBal.totalAvailableLeave ?? prevBal.annualEntitlement,
        previousUtilized: prevBal.leaveUtilized,
        unusedPreviousBalance: unused,
        carryForwardEligible: lt.carryForwardEligible,
        maxPolicyLimit: maxCap,
        eligibleCarryOver: Number(eligible.toFixed(2)),
        expiredAmount: expired,
        expirationDate: computeCarryOverExpirationDate(
          params.destinationLeaveYear,
          lt.expirationPeriodMonths
        ),
        alreadyRecorded: Boolean(existingRec),
        existingCarryOverRecord: existingRec,
      });
    });
  });

  return candidates;
}

/**
 * Full Leave Balance Reconciliation engine comparing all ledger components and flagging anomalies:
 * 1. Negative balances
 * 2. Duplicate or overlapping leave transactions
 * 3. Missing entitlement records
 * 4. Incorrect or duplicate carry-over records
 * 5. Leave taken exceeding available balance
 * 6. Invalid leave dates or zero/negative duration on active records
 * 7. Stored leaveBalances snapshot mismatches vs ledger recalculation
 */
export function reconcileEmployeeLeaveBalances(params: {
  employees: Employee[];
  departments: Department[];
  leaveTypes: LeaveTypeConfig[];
  leaveYear: string;
  leaves: LeaveRecord[];
  leaveEntitlements?: LeaveEntitlement[];
  leaveCarryOvers?: LeaveCarryOverRecord[];
  leaveAdjustments?: LeaveBalanceAdjustment[];
  storedBalances?: EmployeeLeaveBalance[];
  yearEndRecords?: YearEndProcessingRecord[];
  referenceDate?: string;
}): {
  recalculatedBalances: EmployeeLeaveBalance[];
  issues: LeaveReconciliationIssue[];
} {
  const recalculatedBalances = computeAllEmployeeLeaveBalances(params);
  const issues: LeaveReconciliationIssue[] = [];
  const empMap = new Map(params.employees.map((e) => [e.employeeId, e]));
  const deptMap = new Map(params.departments.map((d) => [d.id, d.name]));
  const typeMap = new Map(params.leaveTypes.map((t) => [t.name.toLowerCase(), t]));

  // Check 1, 3, 5, 7 per recalculated balance
  recalculatedBalances.forEach((bal) => {
    const emp = empMap.get(bal.employeeId);
    const empName = emp?.fullName || bal.employeeId;
    const deptName = emp ? deptMap.get(emp.departmentId) || emp.departmentId : "-";

    if (bal.remainingBalance < 0) {
      issues.push({
        id: `REC_NEG_${sanitizeEmployeeDocId(bal.employeeId)}_${bal.leaveTypeId}_${bal.leaveYear}`,
        severity: "High",
        issueType: "NEGATIVE_BALANCE",
        employeeId: bal.employeeId,
        employeeName: empName,
        departmentName: deptName,
        leaveTypeName: bal.leaveTypeName,
        leaveYear: bal.leaveYear,
        description: `Remaining balance is negative (${bal.remainingBalance} d) for ${bal.leaveTypeName} in ${bal.leaveYear}.`,
        expectedValue: ">= 0 d",
        actualValue: `${bal.remainingBalance} d`,
      });
    }

    const totalAvail = bal.totalAvailableLeave ?? (bal.openingBalance + bal.annualEntitlement + bal.carriedForwardBalance + (bal.additionalCredits || 0));
    if (bal.leaveUtilized > totalAvail) {
      issues.push({
        id: `REC_OVER_${sanitizeEmployeeDocId(bal.employeeId)}_${bal.leaveTypeId}_${bal.leaveYear}`,
        severity: "High",
        issueType: "EXCEEDS_AVAILABLE_BALANCE",
        employeeId: bal.employeeId,
        employeeName: empName,
        departmentName: deptName,
        leaveTypeName: bal.leaveTypeName,
        leaveYear: bal.leaveYear,
        description: `Leave taken (${bal.leaveUtilized} d) exceeds total available leave (${totalAvail} d).`,
        expectedValue: `<= ${totalAvail} d`,
        actualValue: `${bal.leaveUtilized} d`,
      });
    }

    if (params.leaveEntitlements && params.leaveEntitlements.length > 0) {
      const hasEnt = params.leaveEntitlements.some(
        (e) =>
          e.employeeId === bal.employeeId &&
          e.leaveYear === bal.leaveYear &&
          (e.leaveTypeId === bal.leaveTypeId ||
            e.leaveTypeName.toLowerCase() === bal.leaveTypeName.toLowerCase())
      );
      if (!hasEnt) {
        issues.push({
          id: `REC_ENT_${sanitizeEmployeeDocId(bal.employeeId)}_${bal.leaveTypeId}_${bal.leaveYear}`,
          severity: "Low",
          issueType: "MISSING_ENTITLEMENT",
          employeeId: bal.employeeId,
          employeeName: empName,
          departmentName: deptName,
          leaveTypeName: bal.leaveTypeName,
          leaveYear: bal.leaveYear,
          description: `No persisted entitlement ledger entry for ${bal.leaveTypeName} (${bal.leaveYear}); using policy fallback (${bal.annualEntitlement} d).`,
          expectedValue: "Entitlement Record",
          actualValue: "Missing",
        });
      }
    }

    const stored = params.storedBalances?.find(
      (sb) =>
        sb.employeeId === bal.employeeId &&
        sb.leaveYear === bal.leaveYear &&
        (sb.leaveTypeId === bal.leaveTypeId ||
          sb.leaveTypeName.toLowerCase() === bal.leaveTypeName.toLowerCase())
    );
    if (stored && Math.abs((stored.remainingBalance ?? 0) - bal.remainingBalance) > 0.01) {
      issues.push({
        id: `REC_SNAP_${sanitizeEmployeeDocId(bal.employeeId)}_${bal.leaveTypeId}_${bal.leaveYear}`,
        severity: "Medium",
        issueType: "SNAPSHOT_MISMATCH",
        employeeId: bal.employeeId,
        employeeName: empName,
        departmentName: deptName,
        leaveTypeName: bal.leaveTypeName,
        leaveYear: bal.leaveYear,
        recordId: stored.id,
        description: `Stored balance snapshot (${stored.remainingBalance} d) differs from ledger recalculation (${bal.remainingBalance} d).`,
        expectedValue: `${bal.remainingBalance} d`,
        actualValue: `${stored.remainingBalance} d`,
      });
    }
  });

  // Check 2 & 6: Leave transactions (invalid dates, zero duration, duplicate/overlapping leaves)
  const yearLeaves = params.leaves.filter(
    (l) => !l.isDeleted && inferLeaveYear(l) === params.leaveYear
  );
  const seenRefNos = new Map<string, LeaveRecord>();
  const activeLeavesByEmp = new Map<string, LeaveRecord[]>();

  yearLeaves.forEach((l) => {
    const emp = empMap.get(l.employeeId);
    const empName = emp?.fullName || l.employeeName || l.employeeId;
    const deptName = emp ? deptMap.get(emp.departmentId) || emp.departmentId : l.departmentName || "-";

    const sDate = parseIsoDateUtc(l.startDate);
    const eDate = parseIsoDateUtc(l.endDate);
    if (!sDate || !eDate || eDate < sDate || (l.status !== "Cancelled" && (l.daysCount ?? 0) <= 0)) {
      issues.push({
        id: `REC_DATE_${l.id}`,
        severity: "High",
        issueType: "INVALID_DATES",
        employeeId: l.employeeId,
        employeeName: empName,
        departmentName: deptName,
        leaveTypeName: l.leaveType,
        leaveYear: params.leaveYear,
        recordId: l.id,
        description: `Invalid date range or duration (${l.startDate || "?"} to ${l.endDate || "?"}, ${l.daysCount} d).`,
        expectedValue: "endDate >= startDate & days > 0",
        actualValue: `${l.startDate}..${l.endDate} (${l.daysCount} d)`,
      });
    }

    if (l.leaveRefNo) {
      const prev = seenRefNos.get(l.leaveRefNo);
      if (prev && prev.id !== l.id) {
        issues.push({
          id: `REC_DUPREF_${l.id}`,
          severity: "Medium",
          issueType: "DUPLICATE_OR_OVERLAPPING_LEAVE",
          employeeId: l.employeeId,
          employeeName: empName,
          departmentName: deptName,
          leaveTypeName: l.leaveType,
          leaveYear: params.leaveYear,
          recordId: l.id,
          description: `Duplicate leave reference number ${l.leaveRefNo} found across multiple records.`,
        });
      } else {
        seenRefNos.set(l.leaveRefNo, l);
      }
    }

    if (l.status !== "Cancelled" && l.approvalStatus !== "Rejected") {
      const list = activeLeavesByEmp.get(l.employeeId) || [];
      list.push(l);
      activeLeavesByEmp.set(l.employeeId, list);
    }
  });

  activeLeavesByEmp.forEach((empLeaves, empId) => {
    const emp = empMap.get(empId);
    const empName = emp?.fullName || empId;
    const deptName = emp ? deptMap.get(emp.departmentId) || emp.departmentId : "-";

    for (let i = 0; i < empLeaves.length; i++) {
      for (let j = i + 1; j < empLeaves.length; j++) {
        const a = empLeaves[i];
        const b = empLeaves[j];
        const aStart = parseIsoDateUtc(a.startDate);
        const aEnd = parseIsoDateUtc(a.endDate);
        const bStart = parseIsoDateUtc(b.startDate);
        const bEnd = parseIsoDateUtc(b.endDate);
        if (aStart && aEnd && bStart && bEnd && aStart <= bEnd && aEnd >= bStart) {
          issues.push({
            id: `REC_OVLP_${a.id}_${b.id}`,
            severity: "High",
            issueType: "DUPLICATE_OR_OVERLAPPING_LEAVE",
            employeeId: empId,
            employeeName: empName,
            departmentName: deptName,
            leaveTypeName: `${a.leaveType} / ${b.leaveType}`,
            leaveYear: params.leaveYear,
            recordId: b.id,
            description: `Overlapping leave records (${a.startDate}..${a.endDate} and ${b.startDate}..${b.endDate}).`,
          });
        }
      }
    }
  });

  // Check 4: Carry-Over policy & duplicate validations
  const seenCarryKeys = new Map<string, LeaveCarryOverRecord>();
  (params.leaveCarryOvers || [])
    .filter((co) => co.destinationLeaveYear === params.leaveYear && co.status !== "Cancelled")
    .forEach((co) => {
      const emp = empMap.get(co.employeeId);
      const empName = emp?.fullName || co.employeeName || co.employeeId;
      const deptName = emp ? deptMap.get(emp.departmentId) || emp.departmentId : co.departmentName || "-";
      const policy = typeMap.get(co.leaveTypeName.toLowerCase());
      const dedupeKey = `${co.employeeId}|${co.leaveTypeName.toLowerCase()}|${co.sourceLeaveYear}|${co.destinationLeaveYear}`;

      if (seenCarryKeys.has(dedupeKey)) {
        issues.push({
          id: `REC_CODUP_${co.id}`,
          severity: "High",
          issueType: "INVALID_CARRY_OVER",
          employeeId: co.employeeId,
          employeeName: empName,
          departmentName: deptName,
          leaveTypeName: co.leaveTypeName,
          leaveYear: co.destinationLeaveYear,
          recordId: co.id,
          description: `Duplicate carry-over from ${co.sourceLeaveYear} to ${co.destinationLeaveYear} for ${co.leaveTypeName}.`,
        });
      } else {
        seenCarryKeys.set(dedupeKey, co);
      }

      if (policy && (!policy.carryForwardEligible || co.carryOverAmount > policy.maxCarryForwardDays)) {
        issues.push({
          id: `REC_COCAP_${co.id}`,
          severity: "High",
          issueType: "INVALID_CARRY_OVER",
          employeeId: co.employeeId,
          employeeName: empName,
          departmentName: deptName,
          leaveTypeName: co.leaveTypeName,
          leaveYear: co.destinationLeaveYear,
          recordId: co.id,
          description: policy.carryForwardEligible
            ? `Carry-over (${co.carryOverAmount} d) exceeds configured policy cap (${policy.maxCarryForwardDays} d).`
            : `${co.leaveTypeName} is not eligible for carry-over, but ${co.carryOverAmount} d was recorded.`,
          expectedValue: policy.carryForwardEligible ? `<= ${policy.maxCarryForwardDays} d` : "0 d",
          actualValue: `${co.carryOverAmount} d`,
        });
      }

      if (co.carryOverAmount > co.unusedPreviousBalance) {
        issues.push({
          id: `REC_COUNUSED_${co.id}`,
          severity: "High",
          issueType: "INVALID_CARRY_OVER",
          employeeId: co.employeeId,
          employeeName: empName,
          departmentName: deptName,
          leaveTypeName: co.leaveTypeName,
          leaveYear: co.destinationLeaveYear,
          recordId: co.id,
          description: `Carry-over (${co.carryOverAmount} d) exceeds unused balance from ${co.sourceLeaveYear} (${co.unusedPreviousBalance} d).`,
          expectedValue: `<= ${co.unusedPreviousBalance} d`,
          actualValue: `${co.carryOverAmount} d`,
        });
      }
    });

  return { recalculatedBalances, issues };
}

