import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_ROLES,
  getDefaultRolePermissions,
  resolveUserPermissions,
  hasPermission,
  assertEmployeeRecordAccess,
  resolveOwnEmployeeRecord,
  MISSING_EMPLOYEE_LINK_MSG,
  INSUFFICIENT_PERMISSION_MSG,
  FIRESTORE_SYNC_ERROR_MSG,
} from "../src/utils/rbacUtils";
import {
  NO_MATCHING_EMPLOYEE_MSG,
  resolveEmployeeLinkCandidates,
} from "../src/utils/employeeLinkingService";
import { getFirebaseErrorMessage } from "../src/firebase";
import { scopeAppStateForEmployee, AppState } from "../src/dbStore";
import type { Employee, User } from "../src/types";

function makeEmployee(overrides: Partial<Employee> & { employeeId: string; email: string }): Employee {
  return {
    firstName: "Test",
    middleName: "User",
    lastName: "Record",
    fullName: "Test User Record",
    gender: "Male",
    dob: "1990-01-01",
    phoneNumber: "+251911000000",
    address: "Addis Ababa",
    departmentId: "DEP_OPS",
    position: "Underwriter",
    employmentType: "Permanent",
    hireDate: "2024-01-01",
    status: "Active",
    createdDate: "2024-01-01",
    createdBy: "hr@ethiopianre.com",
    updatedDate: "2026-01-01",
    updatedBy: "hr@ethiopianre.com",
    ...overrides,
  };
}

function runMedicalAccessAndSyncTests() {
  const allPerms = DEFAULT_ROLES.map((r) => getDefaultRolePermissions(r.id));

  const emp1 = makeEmployee({
    employeeId: "ER/0041",
    uid: "uid_emp1",
    email: "emp1@ethiopianre.com",
    emailLower: "emp1@ethiopianre.com",
    fullName: "Dawit Bekele",
  });
  const emp2 = makeEmployee({
    employeeId: "ER/0042",
    uid: "uid_emp2",
    email: "emp2@ethiopianre.com",
    emailLower: "emp2@ethiopianre.com",
    fullName: "Hanna Alemu",
  });
  const employees = [emp1, emp2];

  // 1. Linked Employee (valid Firebase UID + Employee Master link)
  const linkedEmpUser: User = {
    id: "uid_emp1",
    fullName: "Dawit Bekele",
    email: "emp1@ethiopianre.com",
    password: "",
    role: "Employee",
    employeeId: "ER/0041",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };
  const linkRes = resolveEmployeeLinkCandidates({
    uid: linkedEmpUser.id,
    email: linkedEmpUser.email,
    employees,
    userDoc: linkedEmpUser,
    targetRole: "Employee",
  });
  assert.equal(linkRes.ok, true);
  assert.equal(linkRes.employee?.employeeId, "ER/0041");

  const resolvedOwn = resolveOwnEmployeeRecord(linkedEmpUser, employees);
  assert.equal(resolvedOwn?.employeeId, "ER/0041");

  const empPerms = resolveUserPermissions(linkedEmpUser, DEFAULT_ROLES, allPerms);
  assert.ok(empPerms);
  // Linked employee must NOT be forced into READ-ONLY mode on medical
  assert.equal(hasPermission(empPerms, "medical", "view"), true);
  assert.equal(hasPermission(empPerms, "medical", "create"), true);
  assert.equal(hasPermission(empPerms, "medical", "edit"), true);
  assert.equal(hasPermission(empPerms, "medical", "view", "claims"), true);
  assert.equal(hasPermission(empPerms, "medical", "create", "claims"), true);
  assert.equal(hasPermission(empPerms, "medical", "edit", "claims"), true);
  assert.equal(hasPermission(empPerms, "medical", "view", "family"), true);
  assert.equal(hasPermission(empPerms, "medical", "create", "family"), true);
  assert.equal(hasPermission(empPerms, "medical", "edit", "family"), true);
  // Restricted actions for Employee remain blocked
  assert.equal(hasPermission(empPerms, "medical", "delete"), false);
  assert.equal(hasPermission(empPerms, "medical", "approve"), false);
  assert.equal(hasPermission(empPerms, "medical", "view", "policy"), false);
  assert.equal(hasPermission(empPerms, "medical", "view", "reports"), false);

  // 2. Unlinked Employee -> exact required linking message
  assert.equal(
    NO_MATCHING_EMPLOYEE_MSG,
    "Your account is not linked to an employee record. Please contact HR."
  );
  assert.equal(
    MISSING_EMPLOYEE_LINK_MSG,
    "Your account is not linked to an employee record. Please contact HR."
  );
  const unlinkedUser: User = {
    id: "uid_unlinked",
    fullName: "Unlinked User",
    email: "unlinked@ethiopianre.com",
    password: "",
    role: "Employee",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };
  const missingLinkRes = resolveEmployeeLinkCandidates({
    uid: unlinkedUser.id,
    email: unlinkedUser.email,
    employees,
    userDoc: unlinkedUser,
    targetRole: "Employee",
  });
  assert.equal(missingLinkRes.ok, false);
  assert.equal(missingLinkRes.errorMessage, "Your account is not linked to an employee record. Please contact HR.");
  assert.equal(resolveOwnEmployeeRecord(unlinkedUser, employees), undefined);

  // 3. Employee attempting cross-employee access (URL manipulation / cross-employee target)
  const ownMedAccess = assertEmployeeRecordAccess(linkedEmpUser, empPerms, "medical", "ER/0041", employees, []);
  assert.equal(ownMedAccess.allowed, true);
  const crossMedAccess = assertEmployeeRecordAccess(linkedEmpUser, empPerms, "medical", "ER/0042", employees, []);
  assert.equal(crossMedAccess.allowed, false);

  const scopedState = scopeAppStateForEmployee(
    {
      users: [linkedEmpUser],
      departments: [],
      employees,
      holidays: [],
      attendance: [],
      leaves: [],
      familyMembers: [
        { id: "FM1", employeeId: "ER/0041" } as any,
        { id: "FM2", employeeId: "ER/0042" } as any,
      ],
      medicalExpenses: [
        { id: "ME1", employeeId: "ER/0041", status: "Pending" } as any,
        { id: "ME2", employeeId: "ER/0042", status: "Approved" } as any,
      ],
      config: {} as any,
      logs: [],
      currentUser: linkedEmpUser,
      emailLogs: [],
      salaryComponents: [],
      payrollPeriods: [],
      salaryStructures: [],
      payrollRecords: [],
      payslips: [],
      payslipDistributionLogs: [],
      payrollApprovals: [],
      payrollImportLogs: [],
      roles: DEFAULT_ROLES,
      rolePermissions: allPerms,
      hrRequests: [],
      notifications: [],
      driveAssociations: [],
    } as AppState,
    "ER/0041",
    linkedEmpUser
  );
  assert.deepEqual(scopedState.familyMembers.map((f) => f.employeeId), ["ER/0041"]);
  assert.deepEqual(scopedState.medicalExpenses.map((m) => m.employeeId), ["ER/0041"]);

  // Exact error copy verification
  assert.equal(INSUFFICIENT_PERMISSION_MSG, "You do not have permission to perform this action.");
  assert.equal(
    FIRESTORE_SYNC_ERROR_MSG,
    "Unable to synchronize your records. Please retry or contact the system administrator."
  );
  assert.equal(
    getFirebaseErrorMessage({ code: "unavailable" }, "fallback", "Employee"),
    "Unable to synchronize your records. Please retry or contact the system administrator."
  );

  // 4. HR Officer permissions
  const hrUser: User = {
    id: "uid_hr",
    fullName: "HR Officer",
    email: "hr@ethiopianre.com",
    password: "",
    role: "HR Officer",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };
  const hrPerms = resolveUserPermissions(hrUser, DEFAULT_ROLES, allPerms);
  assert.ok(hrPerms);
  assert.equal(hasPermission(hrPerms, "medical", "view"), true);
  assert.equal(hasPermission(hrPerms, "medical", "create"), true);
  assert.equal(hasPermission(hrPerms, "medical", "edit"), true);
  assert.equal(hasPermission(hrPerms, "medical", "delete"), true);
  assert.equal(hasPermission(hrPerms, "medical", "approve"), true);

  // 5. Administrator permissions & Firestore Rules integrity
  const adminUser: User = {
    id: "uid_admin",
    fullName: "System Admin",
    email: "admin@ethiopianre.com",
    password: "",
    role: "Administrator",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };
  const adminPerms = resolveUserPermissions(adminUser, DEFAULT_ROLES, allPerms);
  assert.ok(adminPerms);
  assert.equal(hasPermission(adminPerms, "medical", "manage"), true);
  assert.equal(hasPermission(adminPerms, "medical", "view", "policy"), true);

  const rulesContent = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
  assert.ok(rulesContent.includes("function isValidFamilyMember(data)"));
  assert.ok(rulesContent.includes("function isValidMedicalExpense(data)"));
  assert.ok(rulesContent.includes("essCapabilitiesVersion', 1) < 5"));
  assert.ok(rulesContent.includes("existing().get('status', 'Pending') == 'Pending'"));

  console.log("PASS: All Medical access, employee linking, RBAC, and sync message verification checks succeeded.");
}

runMedicalAccessAndSyncTests();
