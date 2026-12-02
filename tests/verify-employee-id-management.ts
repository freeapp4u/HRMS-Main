/**
 * Ethio-Re HRMS — HR-Controlled Employee ID Management Verification Suite
 *
 * Verifies:
 *   1. Official Employee ID format validation & verbatim preservation (ER/0029, 0041, HR-007/2026)
 *   2. Rejection of blank/invalid IDs, case-insensitive duplicates, doc-key collisions, and duplicate emails
 *   3. Sanitization of composite Firestore/Storage keys while preserving verbatim employeeId
 *   4. Automatic email-to-UID linking retrieves HR-entered Employee ID verbatim & never auto-creates
 *   5. Composite IDs in Leave & Payroll utilities sanitize '/' cleanly while storing verbatim employeeId
 *   6. Static audit of Employees.tsx, App.tsx, firestore.rules, storage.rules, and firebase-blueprint.json
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  sanitizeEmployeeDocId,
  isValidOfficialEmployeeId,
  findEmployeeIdCollision,
  validateEmployeeForm,
} from "../src/utils/validation";
import { resolveEmployeeLinkCandidates } from "../src/utils/employeeLinkingService";
import { calculateEmployeeLeaveBalance, reconcileEmployeeLeaveBalances } from "../src/utils/leaveUtils";
import { calculateEmployeePayrollRecord, DEFAULT_TAX_CONFIG } from "../src/utils/payrollUtils";
import { buildLeaveImportCommitPlan, validateUnifiedLeaveCsvRows } from "../src/utils/leaveCsvImport";
import type { Department, Employee, LeaveTypeConfig } from "../src/types";

const DEPARTMENTS: Department[] = [
  {
    id: "DEP01",
    name: "Underwriting & Claims",
    code: "UWC",
    description: "Core underwriting",
    status: "Active",
    createdDate: "2024-01-01",
    updatedDate: "2024-01-01",
  },
];

function makeEmployee(overrides: Partial<Employee> & { employeeId: string; email: string }): Employee {
  return {
    firstName: "Abebe",
    middleName: "Kebede",
    lastName: "Tesfaye",
    fullName: "Abebe Kebede Tesfaye",
    gender: "Male",
    dob: "1990-05-12",
    phoneNumber: "+251911223344",
    address: "Addis Ababa",
    departmentId: "DEP01",
    position: "Senior Underwriter",
    employmentType: "Permanent",
    hireDate: "2024-01-15",
    status: "Active",
    createdDate: "2024-01-15",
    createdBy: "hr@ethiopianre.com",
    updatedDate: "2024-01-15",
    updatedBy: "hr@ethiopianre.com",
    ...overrides,
  };
}

function run() {
  // 1. Official HR-entered Employee IDs accepted & preserved verbatim
  const validOfficialIds = ["ER/0029", "0041", "HR-007/2026", "EMP001", "A.01", "er/0099"];
  for (const id of validOfficialIds) {
    assert.equal(isValidOfficialEmployeeId(id), true, `Expected valid official ID: ${id}`);
  }

  // Invalid / malformed IDs rejected
  const invalidIds = ["", "   ", "ER 0029", "../0029", "ER//0029", "/ER0029", "ER0029/", ".001", "-001", "A".repeat(65)];
  for (const bad of invalidIds) {
    assert.equal(isValidOfficialEmployeeId(bad), false, `Expected invalid official ID: "${bad}"`);
  }

  // 2. validateEmployeeForm in "add" mode enforces manual Employee ID, uniqueness & email uniqueness
  const existingEmployees: Employee[] = [
    makeEmployee({ employeeId: "ER/0029", email: "abebe.kebede@ethiopianre.com" }),
    makeEmployee({ employeeId: "0041", email: "tigist.alemu@ethiopianre.com", fullName: "Tigist Alemu" }),
  ];

  // Missing Employee ID -> rejected
  {
    const res = validateEmployeeForm(
      {
        employeeId: "   ",
        firstName: "Dawit",
        middleName: "Mulu",
        lastName: "Bekele",
        gender: "Male",
        dob: "1992-01-01",
        email: "dawit.mulu@ethiopianre.com",
        phoneNumber: "+251911000111",
        address: "Addis Ababa",
        departmentId: "DEP01",
        position: "Analyst",
        employmentType: "Permanent",
        hireDate: "2025-01-01",
        status: "Active",
      },
      existingEmployees,
      DEPARTMENTS,
      "add"
    );
    assert.equal(res.valid, false);
    assert.ok(res.errors.employeeId?.toLowerCase().includes("required"));
  }

  // Case-insensitive duplicate Employee ID ("er/0029" vs "ER/0029") -> rejected
  {
    const res = validateEmployeeForm(
      {
        employeeId: "er/0029",
        firstName: "Dawit",
        middleName: "Mulu",
        lastName: "Bekele",
        gender: "Male",
        dob: "1992-01-01",
        email: "dawit.mulu@ethiopianre.com",
        phoneNumber: "+251911000111",
        address: "Addis Ababa",
        departmentId: "DEP01",
        position: "Analyst",
        employmentType: "Permanent",
        hireDate: "2025-01-01",
        status: "Active",
      },
      existingEmployees,
      DEPARTMENTS,
      "add"
    );
    assert.equal(res.valid, false);
    assert.ok(res.errors.employeeId?.includes("already exists"));
  }

  // Storage/Firestore key collision ("ER_0029" vs "ER/0029") -> rejected
  {
    const collision = findEmployeeIdCollision("ER_0029", existingEmployees);
    assert.ok(collision.docIdCollision);
    assert.equal(collision.docIdCollision.employeeId, "ER/0029");
  }

  // Duplicate email (normalized trim + lowercase) -> rejected
  {
    const res = validateEmployeeForm(
      {
        employeeId: "ER/0030",
        firstName: "Dawit",
        middleName: "Mulu",
        lastName: "Bekele",
        gender: "Male",
        dob: "1992-01-01",
        email: "  Abebe.Kebede@EthiopianRe.COM ",
        phoneNumber: "+251911000111",
        address: "Addis Ababa",
        departmentId: "DEP01",
        position: "Analyst",
        employmentType: "Permanent",
        hireDate: "2025-01-01",
        status: "Active",
      },
      existingEmployees,
      DEPARTMENTS,
      "add"
    );
    assert.equal(res.valid, false);
    assert.ok(res.errors.email?.includes("already assigned"));
  }

  // Valid new official ID ("ER/0030") -> accepted cleanly
  {
    const res = validateEmployeeForm(
      {
        employeeId: "ER/0030",
        firstName: "Dawit",
        middleName: "Mulu",
        lastName: "Bekele",
        gender: "Male",
        dob: "1992-01-01",
        email: "dawit.mulu@ethiopianre.com",
        phoneNumber: "+251911000111",
        address: "Addis Ababa",
        departmentId: "DEP01",
        position: "Analyst",
        employmentType: "Permanent",
        hireDate: "2025-01-01",
        status: "Active",
      },
      existingEmployees,
      DEPARTMENTS,
      "add"
    );
    assert.equal(res.valid, true, `Unexpected validation errors: ${JSON.stringify(res.errors)}`);
  }

  // 3. Sanitized doc ID preserves safe Firestore characters while keeping employeeId verbatim
  assert.equal(sanitizeEmployeeDocId("ER/0029"), "ER_0029");
  assert.equal(sanitizeEmployeeDocId("0041"), "0041");
  assert.equal(sanitizeEmployeeDocId("HR-007/2026"), "HR-007_2026");

  // 4. Automatic Firebase UID linking resolves HR-entered "ER/0029" verbatim & blocks unmatched users
  {
    const linked = resolveEmployeeLinkCandidates({
      uid: "firebase_uid_0029",
      email: "  ABEBE.KEBEDE@ethiopianre.com ",
      employees: existingEmployees,
      targetRole: "Employee",
    });
    assert.equal(linked.ok, true);
    assert.equal(linked.status, "linked");
    assert.equal(linked.employee?.employeeId, "ER/0029");
    assert.equal(linked.needsUidBinding, true);

    const missing = resolveEmployeeLinkCandidates({
      uid: "firebase_uid_unknown",
      email: "unknown.user@ethiopianre.com",
      employees: existingEmployees,
      targetRole: "Employee",
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.status, "unlinked_missing");
  }

  // 5. Composite document IDs in Leave & Payroll utils sanitize '/' cleanly while preserving employeeId verbatim
  {
    const annualLt: LeaveTypeConfig = {
      id: "LT_ANNUAL",
      name: "Annual Leave",
      code: "AL",
      description: "Annual",
      annualEntitlement: 20,
      isPaid: true,
      accrualRule: "Annual",
      carryForwardEligible: true,
      maxCarryForwardDays: 10,
      expirationPeriodMonths: 6,
      requiresSupportingDocument: false,
      status: "Active",
    };

    const empSlashed = existingEmployees[0]; // ER/0029
    const bal = calculateEmployeeLeaveBalance(empSlashed.employeeId, annualLt, "2026", [], 0, 0, {
      employee: empSlashed,
      departmentName: "Underwriting & Claims",
    });
    assert.match(bal.id, /^[a-zA-Z0-9_\-]+$/);
    assert.equal(bal.id, "BAL_ER_0029_LT_ANNUAL_2026");
    assert.equal(bal.employeeId, "ER/0029");

    const recon = reconcileEmployeeLeaveBalances({
      employees: [empSlashed],
      departments: DEPARTMENTS,
      leaveTypes: [annualLt],
      leaveYear: "2026",
      leaves: [],
      leaveEntitlements: [],
    });
    assert.equal(recon.recalculatedBalances[0].employeeId, "ER/0029");

    // Leave CSV Import Plan keeps ER/0029 verbatim and sanitizes ENT_ / CO_ / ADJ_IMP_ doc IDs
    const { validatedRows, summary } = validateUnifiedLeaveCsvRows({
      parsedRows: [
        {
          csvRowNumber: 2,
          employeeId: "er/0029",
          employeeName: "Abebe Kebede Tesfaye",
          department: "Underwriting & Claims",
          leaveType: "Annual Leave",
          leaveYear: "2025",
          openingBalanceRaw: "0",
          annualEntitlementRaw: "20",
          carryOverDaysRaw: "4",
          carryOverSourceYear: "2024",
          carryOverExpiryDate: "2025-06-30",
          additionalCreditsRaw: "1",
          leaveTakenRaw: "10",
          leaveAdjustmentsRaw: "1",
          remainingBalanceRaw: "14",
          approvalReference: "HR-REF-1",
          remarks: "Slashed ID test",
        },
      ],
      employees: [empSlashed],
      departments: DEPARTMENTS,
      leaveTypes: [annualLt],
      leaves: [],
      existingEntitlements: [],
      existingCarryOvers: [],
      existingAdjustments: [],
      openingBalanceInterpretation: "excludes_carry_over",
    });
    assert.equal(validatedRows[0].isValid, true, `CSV validation errors: ${validatedRows[0].errors.join(", ")}`);
    assert.equal(validatedRows[0].employeeId, "ER/0029");

    const plan = buildLeaveImportCommitPlan({
      filename: "test.csv",
      validatedRows,
      summary,
      openingBalanceInterpretation: "excludes_carry_over",
      skipExistingRecords: false,
      employees: [empSlashed],
      departments: DEPARTMENTS,
      leaveTypes: [annualLt],
      leaves: [],
      existingEntitlements: [],
      existingCarryOvers: [],
      existingAdjustments: [],
      actorId: "admin_uid",
      actorEmail: "admin@ethiopianre.com",
      actorRole: "Administrator",
    });
    assert.equal(plan.entitlements[0].id, "ENT_ER_0029_LT_ANNUAL_2025");
    assert.equal(plan.entitlements[0].employeeId, "ER/0029");
    assert.equal(plan.carryOvers[0].id, "CO_ER_0029_LT_ANNUAL_2024_2025");
    assert.equal(plan.adjustments[0].id, "ADJ_IMP_ER_0029_LT_ANNUAL_2025_CR");
    assert.equal(plan.adjustments[1].id, "ADJ_IMP_ER_0029_LT_ANNUAL_2025_DB");

    // Payroll record sanitizes PR_ doc ID while preserving ER/0029
    const pr = calculateEmployeePayrollRecord(
      empSlashed,
      {
        id: "SS_ER_0029",
        employeeId: "ER/0029",
        basicSalary: 25000,
        positionAllowance: 2000,
        transportAllowance: 1500,
        housingAllowance: 0,
        responsibilityAllowance: 0,
        telephoneAllowance: 500,
        overtimeAmount: 0,
        otherEarnings: 0,
        recurringDeductions: { LOAN: 0, OD: 0 },
        isPensionEligible: true,
        effectiveDate: "2026-01-01",
        updatedBy: "hr@ethiopianre.com",
        updatedDate: "2026-01-01",
      },
      { id: "PP_2026_01", periodName: "January 2026" },
      DEFAULT_TAX_CONFIG,
      "Underwriting & Claims",
      "hr@ethiopianre.com"
    );
    assert.equal(pr.id, "PR_PP_2026_01_ER_0029");
    assert.equal(pr.employeeId, "ER/0029");
  }

  // 6. Static checks confirming no auto-generation and consistent rules/blueprint alignment
  {
    const employeesTsx = fs.readFileSync(path.resolve("src/components/Employees.tsx"), "utf8");
    assert.ok(!employeesTsx.includes("EMP${nextId"), "Employees.tsx must not auto-generate EMP sequential IDs");
    assert.ok(!employeesTsx.includes("employeeId: employeeId.trim().toUpperCase()"), "Employees.tsx must preserve Employee ID casing verbatim");
    assert.ok(employeesTsx.includes("Reassign Official ID"), "Employees.tsx should expose Admin-only audited Employee ID reassignment");

    const firestoreRules = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
    assert.ok(firestoreRules.includes("function isValidEmployeeIdValue(id)"), "firestore.rules must define isValidEmployeeIdValue");
    assert.ok(firestoreRules.includes("function normalizeEmpDocId(empId)"), "firestore.rules must define normalizeEmpDocId");
    assert.ok(firestoreRules.includes("function isValidEmployeeRecord(data, empDocId)"), "firestore.rules must define isValidEmployeeRecord");
    assert.ok(!firestoreRules.includes("isValidId(data.employeeId)"), "firestore.rules must use isValidEmployeeIdValue for data.employeeId");
    assert.ok(!firestoreRules.includes("isValidId(incoming().employeeId)"), "firestore.rules must use isValidEmployeeIdValue for incoming().employeeId");

    const storageRules = fs.readFileSync(path.resolve("storage.rules"), "utf8");
    assert.ok(storageRules.includes(".replace('[^a-zA-Z0-9_\\\\-]', '_')"), "storage.rules must match sanitized official Employee ID folders");

    const blueprint = fs.readFileSync(path.resolve("firebase-blueprint.json"), "utf8");
    assert.ok(blueprint.includes("^[a-zA-Z0-9/_\\\\.\\\\-]+$"), "firebase-blueprint.json must allow official Employee ID pattern");
  }

  console.log("PASS: All HR-Controlled Employee ID Management assertions succeeded.");
}

run();
