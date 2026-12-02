import type {
  ActivityLog,
  Department,
  Employee,
  EmployeeLeaveBalance,
  LeaveBalanceAdjustment,
  LeaveCarryOverRecord,
  LeaveEntitlement,
  LeaveImportLog,
  LeaveRecord,
  LeaveTypeConfig,
  OpeningBalanceInterpretation,
} from "../types";
import {
  calculateEmployeeLeaveBalance,
  computeCarryOverExpirationDate,
  inferLeaveYear,
} from "./leaveUtils";
import { sanitizeEmployeeDocId } from "./validation";

export const UNIFIED_LEAVE_CSV_HEADERS = [
  "Employee ID",
  "Employee Name",
  "Department",
  "Leave Type",
  "Leave Year",
  "Opening Balance",
  "Annual Entitlement",
  "Carry-Over Days",
  "Carry-Over Source Year",
  "Carry-Over Expiry Date",
  "Additional Credits",
  "Leave Taken",
  "Leave Adjustments",
  "Remaining Balance",
  "Approval Reference",
  "Remarks",
] as const;

export interface ParsedLeaveCsvRow {
  csvRowNumber: number;
  employeeId: string;
  employeeName: string;
  department: string;
  leaveType: string;
  leaveYear: string;
  openingBalanceRaw: string;
  annualEntitlementRaw: string;
  carryOverDaysRaw: string;
  carryOverSourceYear: string;
  carryOverExpiryDate: string;
  additionalCreditsRaw: string;
  leaveTakenRaw: string;
  leaveAdjustmentsRaw: string;
  remainingBalanceRaw: string;
  approvalReference: string;
  remarks: string;
}

export interface ValidatedLeaveCsvRow {
  csvRowNumber: number;
  employeeId: string;
  employeeName: string;
  departmentId: string;
  departmentName: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveYear: string;
  openingBalance: number;
  annualEntitlement: number;
  carryOverDays: number;
  carryOverSourceYear: string;
  carryOverExpiryDate?: string;
  additionalCredits: number;
  leaveTaken: number;
  leaveAdjustments: number;
  computedTotalAvailable: number;
  computedRemainingBalance: number;
  providedRemainingBalance?: number;
  approvalReference: string;
  remarks: string;
  status: "valid" | "invalid" | "duplicate" | "existing";
  isValid: boolean;
  isDuplicateInCsv: boolean;
  isExistingRecord: boolean;
  errors: string[];
  warnings: string[];
}

export interface LeaveCsvValidationSummary {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  existingCount: number;
  readyCount: number;
  yearsCovered: string[];
}

export interface LeaveCsvImportCommitPlan {
  importBatchId: string;
  importLog: LeaveImportLog;
  entitlements: LeaveEntitlement[];
  carryOvers: LeaveCarryOverRecord[];
  adjustments: LeaveBalanceAdjustment[];
  recalculatedBalances: EmployeeLeaveBalance[];
  auditLog: ActivityLog;
  activityLog: ActivityLog;
  summary: {
    importedNew: number;
    updatedExisting: number;
    skipped: number;
    yearsCovered: string[];
  };
}

function escapeCsvCell(value: string | number | undefined | null): string {
  const str = String(value ?? "");
  if (str.includes('"') || str.includes(",") || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateUnifiedLeaveCsvTemplate(): string {
  return `${UNIFIED_LEAVE_CSV_HEADERS.map(escapeCsvCell).join(",")}\r\n`;
}

export function generateUnifiedLeaveSampleCsv(
  employees: Employee[] = [],
  departments: Department[] = [],
  leaveTypes: LeaveTypeConfig[] = []
): string {
  const activeEmps = employees.filter((e) => !e.isDeleted && e.status === "Active");
  const emp1 = activeEmps[0];
  const emp2 = activeEmps[1] || activeEmps[0];
  const dept1 = emp1 ? departments.find((d) => d.id === emp1.departmentId)?.name || emp1.departmentId : "Finance & Accounts";
  const dept2 = emp2 ? departments.find((d) => d.id === emp2.departmentId)?.name || emp2.departmentId : "Underwriting & Claims";

  const activeTypes = leaveTypes.filter((t) => t.status === "Active");
  const annualType = activeTypes.find((t) => t.name.toLowerCase().includes("annual")) || activeTypes[0];
  const sickType = activeTypes.find((t) => t.name.toLowerCase().includes("sick")) || activeTypes[1];

  const annualName = annualType?.name || "Annual Leave";
  const annualEnt = annualType?.annualEntitlement ?? 20;
  const maxCo = annualType?.carryForwardEligible ? Math.min(10, annualType.maxCarryForwardDays || 10) : 0;
  const sickName = sickType?.name || "Sick Leave";
  const sickEnt = sickType?.annualEntitlement ?? 12;

  const e1Id = emp1?.employeeId || "EMP001";
  const e1Name = emp1?.fullName || "Abebe Bikila";
  const e2Id = emp2?.employeeId || "EMP002";
  const e2Name = emp2?.fullName || "Tigist Alemu";

  const co2024 = Math.min(4, maxCo || 4);
  const co2025 = Math.min(6, maxCo || 6);

  const sampleRows: (string | number)[][] = [
    [e1Id, e1Name, dept1, annualName, "2023", 0, annualEnt, 0, "", "", 0, Math.max(0, annualEnt - 4), 0, 4, "HR-INIT-2023", "2023 historical baseline"],
    [e1Id, e1Name, dept1, annualName, "2024", 0, annualEnt, co2024, "2023", "2024-06-30", 1, Math.max(0, annualEnt + co2024 + 1 - 6), 0, 6, "CO-2023-2024", "2024 with approved 2023 carry-over"],
    [e1Id, e1Name, dept1, annualName, "2025", 0, annualEnt, co2025, "2024", "2025-06-30", 0, 12, 1, annualEnt + co2025 - 13, "CO-2024-2025", "2025 multi-year ledger with 1d expiry debit"],
    [e1Id, e1Name, dept1, sickName, "2024", 0, sickEnt, 0, "", "", 0, 2, 0, Math.max(0, sickEnt - 2), "MED-2024", "2024 sick leave summary"],
    [e2Id, e2Name, dept2, annualName, "2023", 2, annualEnt, 0, "", "", 0, Math.max(0, annualEnt - 3), 0, 5, "HR-INIT-2023", "2023 opening + entitlement"],
    [e2Id, e2Name, dept2, annualName, "2024", 0, annualEnt, Math.min(5, maxCo || 5), "2023", "2024-06-30", 0, 15, 0, annualEnt + Math.min(5, maxCo || 5) - 15, "CO-2023-2024", "2024 carry-over and taken"],
    [e2Id, e2Name, dept2, annualName, "2025", 0, annualEnt, Math.min(5, maxCo || 5), "2024", "2025-06-30", 2, 10, 0, annualEnt + Math.min(5, maxCo || 5) + 2 - 10, "HR-ADJ-2025", "2025 compensatory credit + taken"],
  ];

  const headerLine = UNIFIED_LEAVE_CSV_HEADERS.map(escapeCsvCell).join(",");
  const bodyLines = sampleRows.map((r) => r.map(escapeCsvCell).join(","));
  return `${headerLine}\r\n${bodyLines.join("\r\n")}\r\n`;
}

function parseCsvMatrix(rawText: string): string[][] {
  const cleanText = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (cleanText[i + 1] === "\n") i++;
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

export function parseLeaveCsvText(rawText: string): {
  headerErrors: string[];
  rows: ParsedLeaveCsvRow[];
} {
  const matrix = parseCsvMatrix(rawText);
  if (matrix.length === 0) {
    return { headerErrors: ["The uploaded CSV file is empty."], rows: [] };
  }

  const rawHeaders = matrix[0].map((h) => h.trim());
  const headerIndexMap = new Map<string, number>();
  rawHeaders.forEach((h, idx) => {
    const norm = h.toLowerCase().replace(/\s+/g, " ");
    if (!headerIndexMap.has(norm)) headerIndexMap.set(norm, idx);
  });

  const missingHeaders = UNIFIED_LEAVE_CSV_HEADERS.filter(
    (expected) => !headerIndexMap.has(expected.toLowerCase())
  );

  const headerErrors: string[] = [];
  if (missingHeaders.length > 0) {
    headerErrors.push(
      `Missing required unified template column(s): ${missingHeaders.join(", ")}. Please download and use the official Unified Multi-Year Leave CSV Template.`
    );
    return { headerErrors, rows: [] };
  }

  const getCell = (row: string[], colName: string): string => {
    const idx = headerIndexMap.get(colName.toLowerCase());
    if (idx === undefined || idx >= row.length) return "";
    return (row[idx] ?? "").trim();
  };

  const rows: ParsedLeaveCsvRow[] = [];
  for (let rIdx = 1; rIdx < matrix.length; rIdx++) {
    const row = matrix[rIdx];
    const isCompletelyBlank = row.every((c) => !c || !c.trim());
    if (isCompletelyBlank) continue;

    rows.push({
      csvRowNumber: rIdx + 1,
      employeeId: getCell(row, "Employee ID"),
      employeeName: getCell(row, "Employee Name"),
      department: getCell(row, "Department"),
      leaveType: getCell(row, "Leave Type"),
      leaveYear: getCell(row, "Leave Year"),
      openingBalanceRaw: getCell(row, "Opening Balance"),
      annualEntitlementRaw: getCell(row, "Annual Entitlement"),
      carryOverDaysRaw: getCell(row, "Carry-Over Days"),
      carryOverSourceYear: getCell(row, "Carry-Over Source Year"),
      carryOverExpiryDate: getCell(row, "Carry-Over Expiry Date"),
      additionalCreditsRaw: getCell(row, "Additional Credits"),
      leaveTakenRaw: getCell(row, "Leave Taken"),
      leaveAdjustmentsRaw: getCell(row, "Leave Adjustments"),
      remainingBalanceRaw: getCell(row, "Remaining Balance"),
      approvalReference: getCell(row, "Approval Reference"),
      remarks: getCell(row, "Remarks"),
    });
  }

  if (rows.length === 0) {
    headerErrors.push("No data rows found below the header row in the uploaded CSV file.");
  }

  return { headerErrors, rows };
}

function parseNonNegativeNumber(
  raw: string,
  fieldLabel: string,
  errors: string[],
  defaultIfBlank: number = 0
): number {
  if (!raw.trim()) return defaultIfBlank;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    errors.push(`${fieldLabel} ("${raw}") must be a valid number.`);
    return NaN;
  }
  if (parsed < 0) {
    errors.push(`${fieldLabel} (${parsed}) cannot be negative.`);
    return NaN;
  }
  return Number(parsed.toFixed(2));
}

function isValidIsoCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateUnifiedLeaveCsvRows(params: {
  parsedRows: ParsedLeaveCsvRow[];
  employees: Employee[];
  departments: Department[];
  leaveTypes: LeaveTypeConfig[];
  leaves: LeaveRecord[];
  existingEntitlements: LeaveEntitlement[];
  existingCarryOvers: LeaveCarryOverRecord[];
  existingAdjustments: LeaveBalanceAdjustment[];
  openingBalanceInterpretation: OpeningBalanceInterpretation;
}): {
  validatedRows: ValidatedLeaveCsvRow[];
  summary: LeaveCsvValidationSummary;
} {
  const empById = new Map<string, Employee>();
  params.employees
    .filter((e) => !e.isDeleted)
    .forEach((e) => {
      empById.set(e.employeeId.trim().toUpperCase(), e);
    });

  const deptById = new Map(params.departments.map((d) => [d.id, d]));

  const leaveTypeByKey = new Map<string, LeaveTypeConfig>();
  params.leaveTypes.forEach((lt) => {
    leaveTypeByKey.set(lt.name.trim().toLowerCase(), lt);
    if (lt.code) leaveTypeByKey.set(lt.code.trim().toLowerCase(), lt);
  });

  // Sort working copy chronologically so Carry-Over in year N can be verified against year N-1 in the same CSV
  const chronological = [...params.parsedRows].sort((a, b) => {
    const empCmp = a.employeeId.trim().toUpperCase().localeCompare(b.employeeId.trim().toUpperCase());
    if (empCmp !== 0) return empCmp;
    const ltCmp = a.leaveType.trim().toLowerCase().localeCompare(b.leaveType.trim().toLowerCase());
    if (ltCmp !== 0) return ltCmp;
    const yearA = Number(a.leaveYear) || 0;
    const yearB = Number(b.leaveYear) || 0;
    if (yearA !== yearB) return yearA - yearB;
    return a.csvRowNumber - b.csvRowNumber;
  });

  const seenCsvKeys = new Map<string, number>();
  const csvComputedRemainingByKey = new Map<string, number>();
  const validatedByCsvRow = new Map<number, ValidatedLeaveCsvRow>();

  for (const row of chronological) {
    const errors: string[] = [];
    const warnings: string[] = [];

    const rawEmpId = row.employeeId.trim();
    const emp = rawEmpId ? empById.get(rawEmpId.toUpperCase()) : undefined;
    const canonicalEmpId = emp ? emp.employeeId : rawEmpId;
    if (!rawEmpId) {
      errors.push("Employee ID is required.");
    } else if (!emp) {
      errors.push(`Employee ID "${rawEmpId}" does not exist in Employee Master.`);
    } else if (emp.status !== "Active") {
      warnings.push(`Employee ${emp.employeeId} is marked "${emp.status}".`);
    }

    const empDept = emp ? deptById.get(emp.departmentId) : undefined;
    const canonicalDeptName = empDept?.name || emp?.departmentId || row.department;

    if (emp && row.employeeName.trim()) {
      const normCsvName = row.employeeName.trim().toLowerCase().replace(/\s+/g, " ");
      const normDbName = emp.fullName.trim().toLowerCase().replace(/\s+/g, " ");
      if (normCsvName !== normDbName) {
        errors.push(`Employee Name "${row.employeeName}" does not match "${emp.fullName}" for ${emp.employeeId}.`);
      }
    }

    if (emp && row.department.trim()) {
      const normCsvDept = row.department.trim().toLowerCase().replace(/\s+/g, " ");
      const matchesDept =
        normCsvDept === emp.departmentId.trim().toLowerCase() ||
        (empDept?.name && normCsvDept === empDept.name.trim().toLowerCase().replace(/\s+/g, " ")) ||
        (empDept?.code && normCsvDept === empDept.code.trim().toLowerCase());
      if (!matchesDept) {
        errors.push(`Department "${row.department}" does not match assigned department "${canonicalDeptName}".`);
      }
    }

    const rawLeaveType = row.leaveType.trim();
    const matchedLt = rawLeaveType ? leaveTypeByKey.get(rawLeaveType.toLowerCase()) : undefined;
    const canonicalLtId = matchedLt?.id || rawLeaveType;
    const canonicalLtName = matchedLt?.name || rawLeaveType;
    if (!rawLeaveType) {
      errors.push("Leave Type is required.");
    } else if (!matchedLt) {
      errors.push(`Leave Type "${rawLeaveType}" is not configured in Leave Configuration.`);
    }

    const cleanYear = row.leaveYear.trim();
    const yearNum = Number(cleanYear);
    if (!cleanYear || !/^\d{4}$/.test(cleanYear) || yearNum < 1990 || yearNum > 2100) {
      errors.push(`Leave Year "${row.leaveYear}" must be a valid 4-digit year (e.g. 2024).`);
    }

    const openingBalance = parseNonNegativeNumber(row.openingBalanceRaw, "Opening Balance", errors, 0);
    const annualEntitlement = parseNonNegativeNumber(
      row.annualEntitlementRaw,
      "Annual Entitlement",
      errors,
      matchedLt ? matchedLt.annualEntitlement : 0
    );
    const carryOverDays = parseNonNegativeNumber(row.carryOverDaysRaw, "Carry-Over Days", errors, 0);
    const additionalCredits = parseNonNegativeNumber(row.additionalCreditsRaw, "Additional Credits", errors, 0);
    const leaveTaken = parseNonNegativeNumber(row.leaveTakenRaw, "Leave Taken", errors, 0);
    const leaveAdjustments = parseNonNegativeNumber(row.leaveAdjustmentsRaw, "Leave Adjustments", errors, 0);

    let providedRemainingBalance: number | undefined;
    if (row.remainingBalanceRaw.trim()) {
      const remParsed = Number(row.remainingBalanceRaw.trim());
      if (!Number.isFinite(remParsed)) {
        errors.push(`Remaining Balance ("${row.remainingBalanceRaw}") must be a valid number.`);
      } else {
        providedRemainingBalance = Number(remParsed.toFixed(2));
      }
    }

    const dedupeKey = `${canonicalEmpId.toUpperCase()}|${canonicalLtId.toUpperCase()}|${cleanYear}`;
    let isDuplicateInCsv = false;
    if (rawEmpId && rawLeaveType && /^\d{4}$/.test(cleanYear)) {
      const firstSeenRow = seenCsvKeys.get(dedupeKey);
      if (firstSeenRow !== undefined) {
        isDuplicateInCsv = true;
        errors.push(
          `Duplicate record in CSV: (${canonicalEmpId}, ${canonicalLtName}, ${cleanYear}) already appeared on CSV row ${firstSeenRow}.`
        );
      } else {
        seenCsvKeys.set(dedupeKey, row.csvRowNumber);
      }
    }

    // Resolve Carry-Over source year and expiry validation
    let resolvedSourceYear = row.carryOverSourceYear.trim();
    if (carryOverDays > 0 && !resolvedSourceYear && /^\d{4}$/.test(cleanYear)) {
      resolvedSourceYear = String(yearNum - 1);
    }

    if (resolvedSourceYear) {
      if (!/^\d{4}$/.test(resolvedSourceYear)) {
        errors.push(`Carry-Over Source Year "${resolvedSourceYear}" must be a valid 4-digit year.`);
      } else if (/^\d{4}$/.test(cleanYear) && Number(resolvedSourceYear) >= yearNum) {
        errors.push(
          `Carry-Over Source Year (${resolvedSourceYear}) must be earlier than Leave Year (${cleanYear}).`
        );
      }
    }

    let resolvedExpiryDate: string | undefined = row.carryOverExpiryDate.trim() || undefined;
    if (resolvedExpiryDate && !isValidIsoCalendarDate(resolvedExpiryDate)) {
      errors.push(`Carry-Over Expiry Date "${resolvedExpiryDate}" must use YYYY-MM-DD format.`);
    } else if (!resolvedExpiryDate && carryOverDays > 0 && matchedLt && /^\d{4}$/.test(cleanYear)) {
      resolvedExpiryDate = computeCarryOverExpirationDate(cleanYear, matchedLt.expirationPeriodMonths);
    }

    if (carryOverDays > 0 && matchedLt) {
      if (!matchedLt.carryForwardEligible) {
        errors.push(`${matchedLt.name} is not eligible for carry-over (Carry-Over Days = ${carryOverDays}).`);
      } else if (
        matchedLt.maxCarryForwardDays > 0 &&
        carryOverDays > matchedLt.maxCarryForwardDays
      ) {
        errors.push(
          `Carry-Over Days (${carryOverDays}) exceeds ${matchedLt.name} policy cap (${matchedLt.maxCarryForwardDays} days).`
        );
      }

      if (resolvedSourceYear && /^\d{4}$/.test(resolvedSourceYear)) {
        const sourceKey = `${canonicalEmpId.toUpperCase()}|${canonicalLtId.toUpperCase()}|${resolvedSourceYear}`;
        if (csvComputedRemainingByKey.has(sourceKey)) {
          const prevCsvRemaining = csvComputedRemainingByKey.get(sourceKey)!;
          if (carryOverDays > Math.max(0, prevCsvRemaining) + 0.01) {
            errors.push(
              `Carry-Over Days (${carryOverDays}) exceeds previous year ${resolvedSourceYear} unused balance (${Math.max(0, prevCsvRemaining)} d) from CSV.`
            );
          }
        } else if (emp) {
          const hasStoredPrevYear =
            params.existingEntitlements.some(
              (e) =>
                e.employeeId === emp.employeeId &&
                e.leaveYear === resolvedSourceYear &&
                (e.leaveTypeId === matchedLt.id ||
                  e.leaveTypeName.toLowerCase() === matchedLt.name.toLowerCase())
            ) ||
            params.leaves.some(
              (l) =>
                !l.isDeleted &&
                l.employeeId === emp.employeeId &&
                inferLeaveYear(l) === resolvedSourceYear &&
                l.leaveType.toLowerCase() === matchedLt.name.toLowerCase()
            );

          if (hasStoredPrevYear) {
            const prevBal = calculateEmployeeLeaveBalance(
              emp.employeeId,
              matchedLt,
              resolvedSourceYear,
              params.leaves,
              0,
              0,
              {
                employee: emp,
                leaveEntitlements: params.existingEntitlements,
                leaveCarryOvers: params.existingCarryOvers,
                leaveAdjustments: params.existingAdjustments,
                referenceDate: `${resolvedSourceYear}-12-31`,
              }
            );
            if (carryOverDays > Math.max(0, prevBal.remainingBalance) + 0.01) {
              errors.push(
                `Carry-Over Days (${carryOverDays}) exceeds existing ${resolvedSourceYear} unused balance (${Math.max(0, prevBal.remainingBalance)} d).`
              );
            }
          }
        }
      }
    }

    if (
      params.openingBalanceInterpretation === "includes_carry_over" &&
      !Number.isNaN(openingBalance) &&
      !Number.isNaN(carryOverDays) &&
      carryOverDays > openingBalance + 0.01
    ) {
      errors.push(
        `Opening Balance (${openingBalance}) is marked as including Carry-Over Days, so it cannot be less than Carry-Over Days (${carryOverDays}).`
      );
    }

    const safeOpening = Number.isNaN(openingBalance) ? 0 : openingBalance;
    const safeEnt = Number.isNaN(annualEntitlement) ? 0 : annualEntitlement;
    const safeCo = Number.isNaN(carryOverDays) ? 0 : carryOverDays;
    const safeCredits = Number.isNaN(additionalCredits) ? 0 : additionalCredits;
    const safeTaken = Number.isNaN(leaveTaken) ? 0 : leaveTaken;
    const safeAdj = Number.isNaN(leaveAdjustments) ? 0 : leaveAdjustments;

    const effectiveCo = params.openingBalanceInterpretation === "includes_carry_over" ? 0 : safeCo;
    const computedTotalAvailable = Number(
      (safeOpening + safeEnt + effectiveCo + safeCredits).toFixed(2)
    );
    const computedRemainingBalance = Number(
      (computedTotalAvailable - safeTaken - safeAdj).toFixed(2)
    );

    if (computedRemainingBalance < 0) {
      errors.push(
        `Calculated Remaining Balance (${computedRemainingBalance} d) cannot be negative (Available ${computedTotalAvailable} d - Taken ${safeTaken} d - Adjustments ${safeAdj} d).`
      );
    }

    if (
      providedRemainingBalance !== undefined &&
      Math.abs(providedRemainingBalance - computedRemainingBalance) > 0.01
    ) {
      errors.push(
        `Remaining Balance (${providedRemainingBalance} d) does not match calculated balance (${computedRemainingBalance} d) under "${params.openingBalanceInterpretation === "includes_carry_over" ? "Opening Includes Carry-Over" : "Opening Excludes Carry-Over"}" mode.`
      );
    }

    const isExistingRecord =
      Boolean(emp && matchedLt && /^\d{4}$/.test(cleanYear)) &&
      (params.existingEntitlements.some(
        (e) =>
          e.employeeId === emp!.employeeId &&
          e.leaveYear === cleanYear &&
          (e.leaveTypeId === matchedLt!.id ||
            e.leaveTypeName.toLowerCase() === matchedLt!.name.toLowerCase())
      ) ||
        (safeCo > 0 &&
          params.existingCarryOvers.some(
            (co) =>
              co.employeeId === emp!.employeeId &&
              co.destinationLeaveYear === cleanYear &&
              co.status !== "Cancelled" &&
              (co.leaveTypeId === matchedLt!.id ||
                co.leaveTypeName.toLowerCase() === matchedLt!.name.toLowerCase())
          )));

    if (isExistingRecord && errors.length === 0) {
      warnings.push(
        `Existing leave ledger record found for ${canonicalEmpId} (${canonicalLtName}, ${cleanYear}).`
      );
    }

    if (errors.length === 0 && emp && matchedLt && /^\d{4}$/.test(cleanYear)) {
      csvComputedRemainingByKey.set(dedupeKey, computedRemainingBalance);
    }

    let status: ValidatedLeaveCsvRow["status"] = "valid";
    if (isDuplicateInCsv) status = "duplicate";
    else if (errors.length > 0) status = "invalid";
    else if (isExistingRecord) status = "existing";

    validatedByCsvRow.set(row.csvRowNumber, {
      csvRowNumber: row.csvRowNumber,
      employeeId: canonicalEmpId,
      employeeName: emp?.fullName || row.employeeName,
      departmentId: emp?.departmentId || "",
      departmentName: canonicalDeptName,
      leaveTypeId: canonicalLtId,
      leaveTypeName: canonicalLtName,
      leaveYear: cleanYear,
      openingBalance: safeOpening,
      annualEntitlement: safeEnt,
      carryOverDays: safeCo,
      carryOverSourceYear: resolvedSourceYear,
      carryOverExpiryDate: resolvedExpiryDate,
      additionalCredits: safeCredits,
      leaveTaken: safeTaken,
      leaveAdjustments: safeAdj,
      computedTotalAvailable,
      computedRemainingBalance,
      providedRemainingBalance,
      approvalReference: row.approvalReference.trim(),
      remarks: row.remarks.trim(),
      status,
      isValid: errors.length === 0,
      isDuplicateInCsv,
      isExistingRecord,
      errors,
      warnings,
    });
  }

  // Restore original CSV row order for preview display & error reporting
  const validatedRows = params.parsedRows
    .map((r) => validatedByCsvRow.get(r.csvRowNumber)!)
    .filter(Boolean);

  const yearsSet = new Set<string>();
  validatedRows.forEach((r) => {
    if (/^\d{4}$/.test(r.leaveYear)) yearsSet.add(r.leaveYear);
  });

  const duplicateCount = validatedRows.filter((r) => r.isDuplicateInCsv).length;
  const invalidCount = validatedRows.filter((r) => !r.isValid).length;
  const existingCount = validatedRows.filter((r) => r.isValid && r.isExistingRecord).length;
  const validCount = validatedRows.filter((r) => r.isValid).length;

  return {
    validatedRows,
    summary: {
      totalRows: validatedRows.length,
      validCount,
      invalidCount,
      duplicateCount,
      existingCount,
      readyCount: validCount - existingCount,
      yearsCovered: Array.from(yearsSet).sort(),
    },
  };
}

export function generateLeaveCsvErrorReport(validatedRows: ValidatedLeaveCsvRow[]): string {
  const headers = [
    "CSV Row #",
    "Status",
    "Employee ID",
    "Employee Name",
    "Leave Type",
    "Leave Year",
    "Validation Errors / Warnings",
  ];
  const badRows = validatedRows.filter((r) => !r.isValid || r.warnings.length > 0);
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...badRows.map((r) =>
      [
        r.csvRowNumber,
        r.status.toUpperCase(),
        r.employeeId,
        r.employeeName,
        r.leaveTypeName,
        r.leaveYear,
        [...r.errors, ...r.warnings].join(" | "),
      ]
        .map(escapeCsvCell)
        .join(",")
    ),
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export function buildLeaveImportCommitPlan(params: {
  filename: string;
  validatedRows: ValidatedLeaveCsvRow[];
  summary: LeaveCsvValidationSummary;
  openingBalanceInterpretation: OpeningBalanceInterpretation;
  skipExistingRecords: boolean;
  employees: Employee[];
  departments: Department[];
  leaveTypes: LeaveTypeConfig[];
  leaves: LeaveRecord[];
  existingEntitlements: LeaveEntitlement[];
  existingCarryOvers: LeaveCarryOverRecord[];
  existingAdjustments: LeaveBalanceAdjustment[];
  actorId: string;
  actorEmail: string;
  actorRole: string;
}): LeaveCsvImportCommitPlan {
  const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
  const nowDate = nowStamp.split(" ")[0];
  const importBatchId = `LIMP_${Date.now()}`;

  const empMap = new Map(params.employees.map((e) => [e.employeeId, e]));
  const deptMap = new Map(params.departments.map((d) => [d.id, d.name]));
  const ltMap = new Map(params.leaveTypes.map((lt) => [lt.id, lt]));

  const rowsToApply = params.validatedRows
    .filter((r) => r.isValid && (!params.skipExistingRecords || !r.isExistingRecord))
    .sort((a, b) => Number(a.leaveYear) - Number(b.leaveYear) || a.csvRowNumber - b.csvRowNumber);

  const skippedCount =
    params.validatedRows.length - rowsToApply.length;

  const entitlementsToUpsert: LeaveEntitlement[] = [];
  const carryOversToUpsert: LeaveCarryOverRecord[] = [];
  const adjustmentsToUpsert: LeaveBalanceAdjustment[] = [];
  const affectedPairs = new Map<string, { employeeId: string; leaveYear: string }>();
  const yearsSet = new Set<string>();

  let importedNew = 0;
  let updatedExisting = 0;

  rowsToApply.forEach((row) => {
    const emp = empMap.get(row.employeeId);
    const lt = ltMap.get(row.leaveTypeId);
    if (!emp || !lt) return;

    if (row.isExistingRecord) updatedExisting++;
    else importedNew++;

    yearsSet.add(row.leaveYear);
    affectedPairs.set(`${row.employeeId}|${row.leaveYear}`, {
      employeeId: row.employeeId,
      leaveYear: row.leaveYear,
    });

    // Preserve any existing recorded leave transactions for this (employee, leaveType, year)
    // and store only the historical remainder as importedLeaveTaken so no fake LeaveRecord rows are invented.
    const recordedTaken = params.leaves
      .filter(
        (l) =>
          !l.isDeleted &&
          l.employeeId === row.employeeId &&
          l.leaveType.toLowerCase() === lt.name.toLowerCase() &&
          l.status !== "Cancelled" &&
          l.approvalStatus !== "Rejected" &&
          inferLeaveYear(l) === row.leaveYear
      )
      .reduce((sum, l) => sum + Number(l.daysCount || 0), 0);

    const historicalTakenRemainder = Number(Math.max(0, row.leaveTaken - recordedTaken).toFixed(2));
    const openingIncludesCarryOver = params.openingBalanceInterpretation === "includes_carry_over";

    const safeEmpDocId = sanitizeEmployeeDocId(row.employeeId);
    const entId = `ENT_${safeEmpDocId}_${lt.id}_${row.leaveYear}`;
    const existingEnt = params.existingEntitlements.find((e) => e.id === entId);

    const entitlementRec: LeaveEntitlement = {
      id: entId,
      employeeId: row.employeeId,
      employeeName: emp.fullName,
      employeeEmail: emp.email,
      departmentId: emp.departmentId,
      ownerUid: emp.uid || undefined,
      leaveTypeId: lt.id,
      leaveTypeName: lt.name,
      leaveYear: row.leaveYear,
      openingBalance: row.openingBalance,
      annualEntitlement: row.annualEntitlement,
      openingIncludesCarryOver,
      importedLeaveTaken: historicalTakenRemainder,
      importedAdditionalCredits: row.additionalCredits,
      importedLeaveAdjustments: row.leaveAdjustments,
      importedRemainingBalance: row.computedRemainingBalance,
      approvalReference: row.approvalReference || undefined,
      remarks: row.remarks || undefined,
      importBatchId,
      source: "CSV Import",
      recordedBy: params.actorEmail,
      createdDate: existingEnt?.createdDate || nowStamp,
      updatedDate: nowStamp,
    };
    entitlementsToUpsert.push(entitlementRec);

    if (row.carryOverDays > 0) {
      const srcYear = row.carryOverSourceYear || String(Number(row.leaveYear) - 1);
      const coId = `CO_${safeEmpDocId}_${lt.id}_${srcYear}_${row.leaveYear}`;
      const existingCo = params.existingCarryOvers.find((c) => c.id === coId);
      const carryRec: LeaveCarryOverRecord = {
        id: coId,
        employeeId: row.employeeId,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        departmentId: emp.departmentId,
        departmentName: deptMap.get(emp.departmentId) || emp.departmentId,
        ownerUid: emp.uid || undefined,
        leaveTypeId: lt.id,
        leaveTypeName: lt.name,
        sourceLeaveYear: srcYear,
        destinationLeaveYear: row.leaveYear,
        unusedPreviousBalance: existingCo?.unusedPreviousBalance ?? row.carryOverDays,
        maxPolicyLimit: lt.maxCarryForwardDays || row.carryOverDays,
        carryOverAmount: row.carryOverDays,
        expiredAmount: existingCo?.expiredAmount ?? 0,
        expirationDate:
          row.carryOverExpiryDate ||
          computeCarryOverExpirationDate(row.leaveYear, lt.expirationPeriodMonths),
        approvalReference: row.approvalReference || importBatchId,
        importBatchId,
        status: "Approved",
        recordedDate: nowStamp,
        recordedBy: params.actorEmail,
        remarks: row.remarks || `Imported via CSV batch ${importBatchId}`,
      };
      carryOversToUpsert.push(carryRec);
    }

    if (row.additionalCredits > 0) {
      const crAdjId = `ADJ_IMP_${safeEmpDocId}_${lt.id}_${row.leaveYear}_CR`;
      adjustmentsToUpsert.push({
        id: crAdjId,
        employeeId: row.employeeId,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        ownerUid: emp.uid || undefined,
        leaveTypeId: lt.id,
        leaveTypeName: lt.name,
        leaveYear: row.leaveYear,
        adjustmentType: "Credit",
        amount: row.additionalCredits,
        previousRemaining: Number((row.computedRemainingBalance - row.additionalCredits).toFixed(2)),
        newRemaining: row.computedRemainingBalance,
        reason: row.remarks || `Imported Additional Credits (${row.leaveYear})`,
        referenceDocument: row.approvalReference || importBatchId,
        importBatchId,
        performedBy: params.actorEmail,
        recordedBy: params.actorEmail,
        dateRecorded: nowDate,
        timestamp: nowStamp,
      });
    }

    if (row.leaveAdjustments > 0) {
      const dbAdjId = `ADJ_IMP_${safeEmpDocId}_${lt.id}_${row.leaveYear}_DB`;
      adjustmentsToUpsert.push({
        id: dbAdjId,
        employeeId: row.employeeId,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        ownerUid: emp.uid || undefined,
        leaveTypeId: lt.id,
        leaveTypeName: lt.name,
        leaveYear: row.leaveYear,
        adjustmentType: "Debit",
        amount: row.leaveAdjustments,
        previousRemaining: Number((row.computedRemainingBalance + row.leaveAdjustments).toFixed(2)),
        newRemaining: row.computedRemainingBalance,
        reason: row.remarks || `Imported Leave Adjustments (${row.leaveYear})`,
        referenceDocument: row.approvalReference || importBatchId,
        importBatchId,
        performedBy: params.actorEmail,
        recordedBy: params.actorEmail,
        dateRecorded: nowDate,
        timestamp: nowStamp,
      });
    }
  });

  // Merge upserts with existing state to recompute authoritative EmployeeLeaveBalance snapshots
  const mergedEntMap = new Map(params.existingEntitlements.map((e) => [e.id, e]));
  entitlementsToUpsert.forEach((e) => mergedEntMap.set(e.id, e));
  const mergedEntitlements = Array.from(mergedEntMap.values());

  const mergedCoMap = new Map(params.existingCarryOvers.map((c) => [c.id, c]));
  carryOversToUpsert.forEach((c) => mergedCoMap.set(c.id, c));
  const mergedCarryOvers = Array.from(mergedCoMap.values());

  const mergedAdjMap = new Map(params.existingAdjustments.map((a) => [a.id, a]));
  adjustmentsToUpsert.forEach((a) => mergedAdjMap.set(a.id, a));
  const mergedAdjustments = Array.from(mergedAdjMap.values());

  const activeLeaveTypes = params.leaveTypes.filter((lt) => lt.status === "Active");
  const recalculatedBalances: EmployeeLeaveBalance[] = [];

  affectedPairs.forEach(({ employeeId, leaveYear }) => {
    const emp = empMap.get(employeeId);
    if (!emp) return;
    const deptName = deptMap.get(emp.departmentId) || emp.departmentId;
    activeLeaveTypes.forEach((lt) => {
      recalculatedBalances.push(
        calculateEmployeeLeaveBalance(employeeId, lt, leaveYear, params.leaves, 0, 0, {
          employee: emp,
          departmentName: deptName,
          leaveEntitlements: mergedEntitlements,
          leaveCarryOvers: mergedCarryOvers,
          leaveAdjustments: mergedAdjustments,
          referenceDate: Number(leaveYear) < new Date().getUTCFullYear() ? `${leaveYear}-12-31` : nowDate,
        })
      );
    });
  });

  const yearsCovered = Array.from(yearsSet).sort();
  const status: LeaveImportLog["status"] =
    rowsToApply.length === 0
      ? "Failed"
      : skippedCount > 0 || params.summary.invalidCount > 0
      ? "Completed with Skips"
      : "Completed";

  const importLog: LeaveImportLog = {
    id: importBatchId,
    importBatchId,
    filename: params.filename || "leave_import.csv",
    importedBy: params.actorEmail,
    importedDate: nowStamp,
    openingBalanceInterpretation: params.openingBalanceInterpretation,
    totalRecords: params.summary.totalRows,
    validRecords: params.summary.validCount,
    invalidRecords: params.summary.invalidCount,
    duplicateRecords: params.summary.duplicateCount,
    existingRecords: params.summary.existingCount,
    successfulRecords: importedNew,
    updatedRecords: updatedExisting,
    skippedRecords: skippedCount,
    failedRecords: params.summary.invalidCount,
    yearsCovered: yearsCovered.length > 0 ? yearsCovered : params.summary.yearsCovered,
    status,
    remarks: `Mode: ${params.openingBalanceInterpretation === "includes_carry_over" ? "Opening Includes Carry-Over" : "Opening Excludes Carry-Over"}; Skip Existing: ${params.skipExistingRecords ? "Yes" : "No"}`,
  };

  const auditSummary = `Imported CSV "${importLog.filename}" (${importBatchId}): ${importedNew} created, ${updatedExisting} updated, ${skippedCount} skipped across year(s) ${importLog.yearsCovered.join(", ") || "N/A"}.`;

  const auditLog: ActivityLog = {
    id: `LAUD_${Date.now()}`,
    timestamp: nowStamp,
    userId: params.actorId,
    userEmail: params.actorEmail,
    userRole: params.actorRole,
    module: "Leave Management",
    action: "Multi-Year CSV Import",
    recordEntity: importBatchId,
    details: auditSummary,
  };

  const activityLog: ActivityLog = {
    id: `LOG_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    timestamp: nowStamp,
    userId: params.actorId,
    userEmail: params.actorEmail,
    userRole: params.actorRole,
    module: "Leave",
    action: "Leave CSV Import",
    recordEntity: importBatchId,
    details: auditSummary,
  };

  return {
    importBatchId,
    importLog,
    entitlements: entitlementsToUpsert,
    carryOvers: carryOversToUpsert,
    adjustments: adjustmentsToUpsert,
    recalculatedBalances,
    auditLog,
    activityLog,
    summary: {
      importedNew,
      updatedExisting,
      skipped: skippedCount,
      yearsCovered: importLog.yearsCovered,
    },
  };
}
