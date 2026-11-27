import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  calculateWorkingDaysCount,
  findOverlappingLeaves,
  checkLeaveOverlap,
  computeCarryOverExpirationDate,
  calculateEmployeeLeaveBalance,
  computeCarryOverEligibility,
  reconcileEmployeeLeaveBalances,
} from "../src/utils/leaveUtils";
import {
  UNIFIED_LEAVE_CSV_HEADERS,
  generateUnifiedLeaveCsvTemplate,
  generateUnifiedLeaveSampleCsv,
  parseLeaveCsvText,
  validateUnifiedLeaveCsvRows,
  generateLeaveCsvErrorReport,
  buildLeaveImportCommitPlan,
} from "../src/utils/leaveCsvImport";
import {
  validateLeaveApplicationForm,
  validateLeaveAdjustmentForm,
  validateCarryOverForm,
} from "../src/utils/validation";
import type {
  Department,
  Employee,
  EmployeeLeaveBalance,
  LeaveBalanceAdjustment,
  LeaveCarryOverRecord,
  LeaveEntitlement,
  LeaveRecord,
  LeaveTypeConfig,
} from "../src/types";

function runLeaveVerification() {
  // 1. Working days calculation (UTC, weekends, public holidays, half-day)
  // 2026-01-05 (Mon) .. 2026-01-11 (Sun) = 5 Mon-Fri working days; exclude 2026-01-07 (Ethiopian Christmas Wed) => 4 days
  const holidays = ["2026-01-07"];
  assert.equal(
    calculateWorkingDaysCount("2026-01-05", "2026-01-11", holidays, ["Mon", "Tue", "Wed", "Thu", "Fri"], false),
    4
  );
  // Half-day on a valid working day => 0.5
  assert.equal(
    calculateWorkingDaysCount("2026-01-05", "2026-01-05", holidays, ["Mon", "Tue", "Wed", "Thu", "Fri"], true),
    0.5
  );
  // Holiday-only date => 0 days
  assert.equal(
    calculateWorkingDaysCount("2026-01-07", "2026-01-07", holidays, ["Mon", "Tue", "Wed", "Thu", "Fri"], false),
    0
  );

  // 2. Overlap & invalid date blocking
  const existingLeaves: LeaveRecord[] = [
    {
      id: "L_EXIST_1",
      leaveRefNo: "LVR-2026-0001",
      employeeId: "EMP001",
      leaveType: "Annual Leave",
      leaveYear: "2026",
      startDate: "2026-03-10",
      endDate: "2026-03-12",
      daysCount: 3,
      reason: "Scheduled annual leave",
      status: "Completed",
      approvalStatus: "Approved",
      remarks: "",
      recordedBy: "hr@ethiopianre.com",
      createdDate: "2026-03-01",
      updatedDate: "2026-03-01",
    },
    {
      id: "L_CANCELLED",
      leaveRefNo: "LVR-2026-0002",
      employeeId: "EMP001",
      leaveType: "Annual Leave",
      leaveYear: "2026",
      startDate: "2026-04-01",
      endDate: "2026-04-02",
      daysCount: 2,
      reason: "Cancelled entry",
      status: "Cancelled",
      approvalStatus: "Approved",
      remarks: "",
      recordedBy: "hr@ethiopianre.com",
      createdDate: "2026-03-05",
      updatedDate: "2026-03-06",
    },
  ];

  assert.equal(checkLeaveOverlap("EMP001", "2026-03-11", "2026-03-15", existingLeaves), true);
  assert.equal(findOverlappingLeaves("EMP001", "2026-04-01", "2026-04-02", existingLeaves).length, 0);

  const annualPolicy: LeaveTypeConfig = {
    id: "LT001",
    name: "Annual Leave",
    code: "AL",
    description: "Annual Paid Leave",
    annualEntitlement: 20,
    isPaid: true,
    accrualRule: "Annual",
    carryForwardEligible: true,
    maxCarryForwardDays: 10,
    expirationPeriodMonths: 6,
    requiresSupportingDocument: false,
    status: "Active",
  };

  // End date < Start date rejected
  const invalidOrder = validateLeaveApplicationForm({
    employeeId: "EMP001",
    leaveType: "Annual Leave",
    leaveYear: "2026",
    startDate: "2026-05-10",
    endDate: "2026-05-05",
    daysCount: 0,
    reason: "Invalid order check",
    leaveTypeConfig: annualPolicy,
    existingLeaves,
    mode: "add",
  });
  assert.equal(invalidOrder.valid, false);
  assert.ok(invalidOrder.errors.endDate);

  // Overlapping leave rejected
  const overlapValidation = validateLeaveApplicationForm({
    employeeId: "EMP001",
    leaveType: "Annual Leave",
    leaveYear: "2026",
    startDate: "2026-03-11",
    endDate: "2026-03-13",
    daysCount: 3,
    reason: "Overlap check",
    leaveTypeConfig: annualPolicy,
    existingLeaves,
    mode: "add",
  });
  assert.equal(overlapValidation.valid, false);
  assert.ok(overlapValidation.errors.startDate);

  // Zero working days rejected
  const zeroDaysValidation = validateLeaveApplicationForm({
    employeeId: "EMP001",
    leaveType: "Annual Leave",
    leaveYear: "2026",
    startDate: "2026-01-07",
    endDate: "2026-01-07",
    daysCount: 0,
    reason: "Holiday only check",
    leaveTypeConfig: annualPolicy,
    existingLeaves,
    mode: "add",
  });
  assert.equal(zeroDaysValidation.valid, false);
  assert.ok(zeroDaysValidation.errors.endDate);

  // Manual override requires reason
  const missingOverrideReason = validateLeaveApplicationForm({
    employeeId: "EMP001",
    leaveType: "Annual Leave",
    leaveYear: "2026",
    startDate: "2026-06-01",
    endDate: "2026-06-03",
    daysCount: 2,
    reason: "Override test",
    manualDaysOverride: true,
    daysOverrideReason: "",
    leaveTypeConfig: annualPolicy,
    existingLeaves,
    mode: "add",
  });
  assert.equal(missingOverrideReason.valid, false);
  assert.ok(missingOverrideReason.errors.daysOverrideReason);

  // 3. Unified 13-column Leave Balance formula
  // Total Available = Opening (2) + Entitlement (20) + CarryOver (5) + Credits (3) = 30
  // Taken = 3; Adjustments (Debit 1 + Expiry 1) = 2
  // Remaining = 30 - 3 - 2 = 25
  const emp: Employee = {
    employeeId: "EMP001",
    firstName: "Abebe",
    middleName: "Kebede",
    lastName: "Bikila",
    fullName: "Abebe Kebede Bikila",
    gender: "Male",
    dob: "1990-01-01",
    email: "abebe@ethiopianre.com",
    phoneNumber: "+251911000001",
    address: "Addis Ababa",
    departmentId: "DEP_FIN",
    position: "Senior Accountant",
    employmentType: "Permanent",
    hireDate: "2022-01-01",
    status: "Active",
    createdDate: "2022-01-01",
    createdBy: "admin",
    updatedDate: "2026-01-01",
    updatedBy: "admin",
  };
  const dept: Department = {
    id: "DEP_FIN",
    name: "Finance & Accounts",
    code: "FIN",
    description: "Finance",
    status: "Active",
    createdDate: "2022-01-01",
    updatedDate: "2022-01-01",
  };
  const entitlements: LeaveEntitlement[] = [
    {
      id: "ENT_EMP001_LT001_2026",
      employeeId: "EMP001",
      leaveTypeId: "LT001",
      leaveTypeName: "Annual Leave",
      leaveYear: "2026",
      openingBalance: 2,
      annualEntitlement: 20,
      updatedDate: "2026-01-01",
    },
  ];
  const carryOvers: LeaveCarryOverRecord[] = [
    {
      id: "CO_EMP001_LT001_2025_2026",
      employeeId: "EMP001",
      employeeName: emp.fullName,
      leaveTypeId: "LT001",
      leaveTypeName: "Annual Leave",
      sourceLeaveYear: "2025",
      destinationLeaveYear: "2026",
      unusedPreviousBalance: 7,
      maxPolicyLimit: 10,
      carryOverAmount: 5,
      expiredAmount: 0,
      expirationDate: computeCarryOverExpirationDate("2026", 6),
      status: "Approved",
      recordedDate: "2026-01-02",
      recordedBy: "hr@ethiopianre.com",
    },
  ];
  const adjustments: LeaveBalanceAdjustment[] = [
    {
      id: "ADJ_1",
      employeeId: "EMP001",
      leaveTypeId: "LT001",
      leaveTypeName: "Annual Leave",
      leaveYear: "2026",
      adjustmentType: "Credit",
      amount: 3,
      previousRemaining: 24,
      newRemaining: 27,
      reason: "Weekend duty compensatory leave",
      performedBy: "hr@ethiopianre.com",
      timestamp: "2026-02-01",
    },
    {
      id: "ADJ_2",
      employeeId: "EMP001",
      leaveTypeId: "LT001",
      leaveTypeName: "Annual Leave",
      leaveYear: "2026",
      adjustmentType: "Debit",
      amount: 1,
      previousRemaining: 27,
      newRemaining: 26,
      reason: "Correction debit",
      performedBy: "hr@ethiopianre.com",
      timestamp: "2026-02-02",
    },
    {
      id: "ADJ_3",
      employeeId: "EMP001",
      leaveTypeId: "LT001",
      leaveTypeName: "Annual Leave",
      leaveYear: "2026",
      adjustmentType: "Expiry / Forfeiture",
      amount: 1,
      previousRemaining: 26,
      newRemaining: 25,
      reason: "Expired carry-over",
      performedBy: "hr@ethiopianre.com",
      timestamp: "2026-07-01",
    },
  ];

  assert.equal(computeCarryOverExpirationDate("2026", 6), "2026-06-30");

  const bal = calculateEmployeeLeaveBalance("EMP001", annualPolicy, "2026", existingLeaves, 0, 0, {
    employee: emp,
    departmentName: dept.name,
    leaveEntitlements: entitlements,
    leaveCarryOvers: carryOvers,
    leaveAdjustments: adjustments,
    referenceDate: "2026-05-01",
  });

  assert.equal(bal.openingBalance, 2);
  assert.equal(bal.annualEntitlement, 20);
  assert.equal(bal.carriedForwardBalance, 5);
  assert.equal(bal.additionalCredits, 3);
  assert.equal(bal.totalAvailableLeave, 30);
  assert.equal(bal.leaveUtilized, 3);
  assert.equal(bal.leaveAdjustments, 2);
  assert.equal(bal.remainingBalance, 25);

  // 4. Carry-over eligibility, cap & duplicate validation
  const eligibility = computeCarryOverEligibility({
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy],
    sourceLeaveYear: "2025",
    destinationLeaveYear: "2026",
    leaves: [],
    leaveEntitlements: [],
    leaveCarryOvers: carryOvers,
  });
  assert.equal(eligibility.length, 1);
  assert.equal(eligibility[0].unusedPreviousBalance, 20);
  assert.equal(eligibility[0].eligibleCarryOver, 10); // Capped at maxCarryForwardDays = 10
  assert.equal(eligibility[0].alreadyRecorded, true);

  const dupCoValidation = validateCarryOverForm({
    employeeId: "EMP001",
    leaveTypeId: "LT001",
    sourceLeaveYear: "2025",
    destinationLeaveYear: "2026",
    carryOverAmount: 5,
    unusedPreviousBalance: 7,
    maxPolicyLimit: 10,
    carryForwardEligible: true,
    isDuplicate: true,
  });
  assert.equal(dupCoValidation.valid, false);
  assert.ok(dupCoValidation.errors.coAmount);

  // 5. Adjustment validation for all 5 types + excessive debit block
  for (const adjType of ["Credit", "Debit", "Correction", "Carry-Over", "Expiry / Forfeiture"]) {
    const okAdj = validateLeaveAdjustmentForm({
      employeeId: "EMP001",
      leaveTypeId: "LT001",
      leaveYear: "2026",
      adjustmentType: adjType,
      amount: "2",
      reason: "Valid adjustment",
      currentRemaining: 10,
    });
    assert.equal(okAdj.valid, true, `${adjType} should validate cleanly`);
  }
  const excessiveDebit = validateLeaveAdjustmentForm({
    employeeId: "EMP001",
    leaveTypeId: "LT001",
    leaveYear: "2026",
    adjustmentType: "Debit",
    amount: "15",
    reason: "Too large",
    currentRemaining: 10,
  });
  assert.equal(excessiveDebit.valid, false);

  // 6. Reconciliation engine detecting all 7 anomaly types
  const sickPolicy: LeaveTypeConfig = {
    ...annualPolicy,
    id: "LT002",
    name: "Sick Leave",
    code: "SL",
    annualEntitlement: 5,
    carryForwardEligible: false,
    maxCarryForwardDays: 0,
  };
  const anomalyLeaves: LeaveRecord[] = [
    ...existingLeaves,
    // Overlapping with L_EXIST_1 (2026-03-10..2026-03-12)
    {
      ...existingLeaves[0],
      id: "L_OVLP",
      leaveRefNo: "LVR-2026-0001", // Duplicate refNo
      startDate: "2026-03-12",
      endDate: "2026-03-14",
      daysCount: 3,
    },
    // Invalid dates & negative/zero balance on Sick Leave (8 days > 5 entitlement => negative + exceeds)
    {
      ...existingLeaves[0],
      id: "L_SICK_BAD",
      leaveRefNo: "LVR-2026-0009",
      leaveType: "Sick Leave",
      startDate: "2026-08-10",
      endDate: "2026-08-05",
      daysCount: 8,
    },
  ];
  const anomalyCarryOvers: LeaveCarryOverRecord[] = [
    ...carryOvers,
    // Duplicate carry-over
    { ...carryOvers[0], id: "CO_DUP" },
    // Carry-over on non-eligible Sick Leave exceeding cap
    {
      ...carryOvers[0],
      id: "CO_INELIGIBLE",
      leaveTypeId: "LT002",
      leaveTypeName: "Sick Leave",
      carryOverAmount: 4,
      unusedPreviousBalance: 2,
    },
  ];
  const staleSnapshot: EmployeeLeaveBalance[] = [
    { ...bal, remainingBalance: 99 },
  ];

  const { issues } = reconcileEmployeeLeaveBalances({
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy, sickPolicy],
    leaveYear: "2026",
    leaves: anomalyLeaves,
    leaveEntitlements: entitlements, // Sick Leave missing entitlement
    leaveCarryOvers: anomalyCarryOvers,
    leaveAdjustments: adjustments,
    storedBalances: staleSnapshot,
    referenceDate: "2026-05-01",
  });

  const issueTypes = new Set(issues.map((i) => i.issueType));
  for (const expectedType of [
    "NEGATIVE_BALANCE",
    "EXCEEDS_AVAILABLE_BALANCE",
    "MISSING_ENTITLEMENT",
    "SNAPSHOT_MISMATCH",
    "INVALID_DATES",
    "DUPLICATE_OR_OVERLAPPING_LEAVE",
    "INVALID_CARRY_OVER",
  ] as const) {
    assert.ok(issueTypes.has(expectedType), `Reconciliation must detect ${expectedType}`);
  }

  // 7. Static checks verifying Book Leave / ESS booking removal
  const myLeaveSrc = fs.readFileSync(path.resolve("src/components/ess/MyLeaveView.tsx"), "utf8");
  assert.ok(!myLeaveSrc.includes("Book Leave"), "MyLeaveView must not contain Book Leave");
  assert.ok(!myLeaveSrc.includes("onApplyLeave"), "MyLeaveView must not accept onApplyLeave");
  assert.ok(!myLeaveSrc.includes("onCancelLeave"), "MyLeaveView must not accept onCancelLeave");

  const permsSrc = fs.readFileSync(path.resolve("src/config/permissions.ts"), "utf8");
  assert.ok(!permsSrc.includes('"apply"'), "permissions.ts must not expose leaves apply submenu");

  const rulesSrc = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
  const leavesBlockMatch = rulesSrc.match(/match \/leaves\/\{leaveId\}[\s\S]*?\n\s*\}/);
  assert.ok(leavesBlockMatch, "firestore.rules must define match /leaves/{leaveId}");
  assert.ok(!leavesBlockMatch[0].includes("incoming().status == 'Cancelled'"), "firestore.rules /leaves must not permit Employee leave cancellation");
  assert.ok(!leavesBlockMatch[0].includes("isOwnRecord(incoming().employeeId)"), "firestore.rules /leaves must not permit Employee self-booking");

  // 8. Unified 16-column Multi-Year CSV Template, Sample & UTF-8 BOM Parsing
  const templateCsv = generateUnifiedLeaveCsvTemplate();
  assert.equal(UNIFIED_LEAVE_CSV_HEADERS.length, 16);
  assert.equal(
    templateCsv.trim(),
    "Employee ID,Employee Name,Department,Leave Type,Leave Year,Opening Balance,Annual Entitlement,Carry-Over Days,Carry-Over Source Year,Carry-Over Expiry Date,Additional Credits,Leave Taken,Leave Adjustments,Remaining Balance,Approval Reference,Remarks"
  );
  const sampleCsv = generateUnifiedLeaveSampleCsv([emp], [dept], [annualPolicy, sickPolicy]);
  const parsedSample = parseLeaveCsvText(`\uFEFF${sampleCsv}`);
  assert.equal(parsedSample.headerErrors.length, 0);
  assert.ok(parsedSample.rows.length >= 4);

  // Missing column header triggers immediate validation failure
  const badHeaderParsed = parseLeaveCsvText("Employee ID,Employee Name\nEMP001,Abebe");
  assert.equal(badHeaderParsed.headerErrors.length, 1);

  // 9. 5-Year Multi-Year Import (2021..2025) across Annual & Sick Leave + Calculation Verification
  const fiveYearCsv = [
    UNIFIED_LEAVE_CSV_HEADERS.join(","),
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2021,0,20,0,,,0,14,0,6,REF-21,Year 1",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2022,0,20,6,2021,2022-06-30,0,18,0,8,REF-22,Year 2",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2023,0,20,8,2022,2023-06-30,2,22,1,7,REF-23,Year 3",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2024,0,20,7,2023,2024-06-30,0,21,0,6,REF-24,Year 4",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2025,0,20,6,2024,2025-06-30,0,20,0,6,REF-25,Year 5",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Sick Leave,2024,0,5,0,,,0,2,0,3,MED-24,Sick 2024",
  ].join("\n");
  const parsed5Yr = parseLeaveCsvText(fiveYearCsv);
  assert.equal(parsed5Yr.headerErrors.length, 0);
  const val5Yr = validateUnifiedLeaveCsvRows({
    parsedRows: parsed5Yr.rows,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy, sickPolicy],
    leaves: [],
    existingEntitlements: [],
    existingCarryOvers: [],
    existingAdjustments: [],
    openingBalanceInterpretation: "excludes_carry_over",
  });
  assert.equal(val5Yr.summary.totalRows, 6);
  assert.equal(val5Yr.summary.validCount, 6);
  assert.equal(val5Yr.summary.invalidCount, 0);
  assert.deepEqual(val5Yr.summary.yearsCovered, ["2021", "2022", "2023", "2024", "2025"]);

  const plan5Yr = buildLeaveImportCommitPlan({
    filename: "five_year_history.csv",
    validatedRows: val5Yr.validatedRows,
    summary: val5Yr.summary,
    openingBalanceInterpretation: "excludes_carry_over",
    skipExistingRecords: true,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy, sickPolicy],
    leaves: [],
    existingEntitlements: [],
    existingCarryOvers: [],
    existingAdjustments: [],
    actorId: "uid_hr",
    actorEmail: "hr@ethiopianre.com",
    actorRole: "HR Officer",
  });
  assert.equal(plan5Yr.entitlements.length, 6);
  assert.equal(plan5Yr.carryOvers.length, 4); // 2022, 2023, 2024, 2025
  assert.equal(plan5Yr.adjustments.length, 2); // 2023 Additional Credit (2) & 2023 Debit (1)

  // Verify calculateEmployeeLeaveBalance preserves exact CSV 2023 & 2024 figures without expiring historical carry-over
  const bal2023 = calculateEmployeeLeaveBalance("EMP001", annualPolicy, "2023", [], 0, 0, {
    employee: emp,
    departmentName: dept.name,
    leaveEntitlements: plan5Yr.entitlements,
    leaveCarryOvers: plan5Yr.carryOvers,
    leaveAdjustments: plan5Yr.adjustments,
    referenceDate: "2026-05-01",
  });
  assert.equal(bal2023.carriedForwardBalance, 8);
  assert.equal(bal2023.additionalCredits, 2);
  assert.equal(bal2023.totalAvailableLeave, 30);
  assert.equal(bal2023.leaveUtilized, 22);
  assert.equal(bal2023.leaveAdjustments, 1);
  assert.equal(bal2023.remainingBalance, 7);

  // 10. Opening Balance Includes Carry-Over Mode (no double-counting)
  const includesModeCsv = [
    UNIFIED_LEAVE_CSV_HEADERS.join(","),
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2024,5,20,5,2023,2024-06-30,0,10,0,15,REF-INC,Opening already includes 5d CO",
  ].join("\n");
  const parsedInc = parseLeaveCsvText(includesModeCsv);
  const valInc = validateUnifiedLeaveCsvRows({
    parsedRows: parsedInc.rows,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy],
    leaves: [],
    existingEntitlements: [],
    existingCarryOvers: [],
    existingAdjustments: [],
    openingBalanceInterpretation: "includes_carry_over",
  });
  assert.equal(valInc.validatedRows[0].isValid, true);
  assert.equal(valInc.validatedRows[0].computedTotalAvailable, 25); // 5 + 20 (NOT 5 + 20 + 5)
  assert.equal(valInc.validatedRows[0].computedRemainingBalance, 15);
  const planInc = buildLeaveImportCommitPlan({
    filename: "includes_mode.csv",
    validatedRows: valInc.validatedRows,
    summary: valInc.summary,
    openingBalanceInterpretation: "includes_carry_over",
    skipExistingRecords: true,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy],
    leaves: [],
    existingEntitlements: [],
    existingCarryOvers: [],
    existingAdjustments: [],
    actorId: "uid_hr",
    actorEmail: "hr@ethiopianre.com",
    actorRole: "HR Officer",
  });
  const balInc2024 = calculateEmployeeLeaveBalance("EMP001", annualPolicy, "2024", [], 0, 0, {
    employee: emp,
    leaveEntitlements: planInc.entitlements,
    leaveCarryOvers: planInc.carryOvers,
    leaveAdjustments: planInc.adjustments,
  });
  assert.equal(balInc2024.totalAvailableLeave, 25);
  assert.equal(balInc2024.remainingBalance, 15);

  // 11. Validation Rejections: Invalid Employee, Wrong Dept, Duplicate Row, Balance Mismatch, Carry-Over Cap/Source Violation
  const invalidCsv = [
    UNIFIED_LEAVE_CSV_HEADERS.join(","),
    "EMP999,Ghost User,Finance & Accounts,Annual Leave,2024,0,20,0,,,0,5,0,15,,Missing employee",
    "EMP001,Abebe Kebede Bikila,Wrong Department,Annual Leave,2024,0,20,0,,,0,5,0,15,,Wrong dept",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2024,0,20,0,,,0,5,0,99,,Remaining mismatch",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2024,0,20,0,,,0,5,0,15,,Duplicate key",
    "EMP001,Abebe Kebede Bikila,Finance & Accounts,Annual Leave,2025,0,20,12,2024,2025-06-30,0,5,0,27,,Exceeds 10d policy cap",
  ].join("\n");
  const parsedBad = parseLeaveCsvText(invalidCsv);
  const valBad = validateUnifiedLeaveCsvRows({
    parsedRows: parsedBad.rows,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy],
    leaves: [],
    existingEntitlements: [],
    existingCarryOvers: [],
    existingAdjustments: [],
    openingBalanceInterpretation: "excludes_carry_over",
  });
  assert.equal(valBad.summary.invalidCount, 5);
  assert.ok(valBad.summary.duplicateCount >= 2);
  const errorCsvOut = generateLeaveCsvErrorReport(valBad.validatedRows);
  assert.ok(errorCsvOut.includes("EMP999") && errorCsvOut.includes("Remaining mismatch") || errorCsvOut.includes("does not match"));

  // 12. Re-Upload Idempotency Protection (existing records detected and skipped)
  const reuploadVal = validateUnifiedLeaveCsvRows({
    parsedRows: parsed5Yr.rows,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy, sickPolicy],
    leaves: [],
    existingEntitlements: plan5Yr.entitlements,
    existingCarryOvers: plan5Yr.carryOvers,
    existingAdjustments: plan5Yr.adjustments,
    openingBalanceInterpretation: "excludes_carry_over",
  });
  assert.equal(reuploadVal.summary.existingCount, 6);
  assert.equal(reuploadVal.summary.readyCount, 0);
  const reuploadPlanSkip = buildLeaveImportCommitPlan({
    filename: "reupload.csv",
    validatedRows: reuploadVal.validatedRows,
    summary: reuploadVal.summary,
    openingBalanceInterpretation: "excludes_carry_over",
    skipExistingRecords: true,
    employees: [emp],
    departments: [dept],
    leaveTypes: [annualPolicy, sickPolicy],
    leaves: [],
    existingEntitlements: plan5Yr.entitlements,
    existingCarryOvers: plan5Yr.carryOvers,
    existingAdjustments: plan5Yr.adjustments,
    actorId: "uid_hr",
    actorEmail: "hr@ethiopianre.com",
    actorRole: "HR Officer",
  });
  assert.equal(reuploadPlanSkip.entitlements.length, 0);
  assert.equal(reuploadPlanSkip.summary.skipped, 6);

  console.log("PASS: All Leave Management calculations, multi-year CSV import validations, reconciliation checks, and ESS read-only guarantees succeeded.");
  process.exit(0);
}

runLeaveVerification();
