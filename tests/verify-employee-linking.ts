/**
 * Ethio-Re HRMS — Automatic Employee Account Linking & Menu Removal Verification Suite
 *
 * Tests all automatic linking, conflict, status, normalization, RBAC, and menu removal rules:
 *   1. Existing employee with matching registered email -> auto-links UID, preserves employeeId/role/departmentId
 *   2. Existing employee with different capitalization & spaces -> matches via normalizeEmail + title-case candidates
 *   3. Employee already linked to the same Firebase UID -> continues normally (needsUidBinding: false)
 *   4. Employee already linked to a different Firebase UID -> blocked with uid_mismatch for HR intervention
 *   5. Email not found in Employee Management -> returns unlinked_missing with exact guidance message
 *   6. Duplicate employee records sharing same email -> blocked with duplicate_employees (never auto-picked)
 *   7. Inactive / suspended employee -> blocked with inactive_employee
 *   8. Account Linking menu/submenu completely removed from APP_MODULES, RBAC defaults, safeguards & navigation
 */
import assert from "node:assert/strict";
import {
  NO_MATCHING_EMPLOYEE_MSG,
  normalizeEmail,
  buildTitleCaseEmailCandidates,
  resolveEmployeeLinkCandidates,
} from "../src/utils/employeeLinkingService";
import { APP_MODULES } from "../src/config/permissions";
import {
  DEFAULT_ROLES,
  getDefaultRolePermissions,
  normalizeRolePermissions,
  enforceAdminSafeguard,
  resolveUserPermissions,
  resolveOwnEmployeeRecord,
} from "../src/utils/rbacUtils";
import { canAccessTab } from "../src/utils/navigationUtils";
import { scopeAppStateForEmployee, AppState } from "../src/dbStore";
import type { Employee, User } from "../src/types";

function makeEmployee(overrides: Partial<Employee> & { employeeId: string; email: string }): Employee {
  return {
    firstName: "Sample",
    middleName: "Test",
    lastName: "Employee",
    fullName: "Sample Employee",
    gender: "Male",
    dob: "1990-01-01",
    phoneNumber: "+251911000000",
    address: "Addis Ababa",
    departmentId: "DEP01",
    position: "Analyst",
    employmentType: "Permanent",
    hireDate: "2024-01-01",
    status: "Active",
    createdDate: "2024-01-01",
    createdBy: "admin@ethiopianre.com",
    updatedDate: "2024-01-01",
    updatedBy: "admin@ethiopianre.com",
    ...overrides,
  };
}

function makeUser(overrides: Partial<User> & { id: string; email: string; role: User["role"] }): User {
  return {
    fullName: "Sample User",
    password: "",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
    ...overrides,
  };
}

function run() {
  const adminActor = makeUser({ id: "uid_admin", email: "admin@ethiopianre.com", role: "Administrator" });
  const hrActor = makeUser({ id: "uid_hr", email: "hr@ethiopianre.com", role: "HR Officer" });
  const empActor = makeUser({ id: "uid_emp1", email: "abebe@ethiopianre.com", role: "Employee", employeeId: "EMP001" });
  const auditorActor = makeUser({ id: "uid_aud", email: "auditor@ethiopianre.com", role: "Auditor" });
  const accountantActor = makeUser({ id: "uid_acc", email: "accountant@ethiopianre.com", role: "Accountant" });

  // 1. Existing employee with matching registered email -> auto-links without altering employeeId, role, or departmentId
  {
    const existingEmp = makeEmployee({
      employeeId: "EMP001",
      fullName: "Abebe Bikila",
      email: "abebe.bikila@ethiopianre.com",
      departmentId: "DEP_ACTUARIAL",
      role: "Department Head",
      status: "Active",
    });
    const res = resolveEmployeeLinkCandidates({
      uid: "uid_new_firebase_1",
      email: "abebe.bikila@ethiopianre.com",
      employees: [existingEmp],
      targetRole: "Employee",
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, "linked");
    assert.equal(res.matchedBy, "emailLower");
    assert.equal(res.needsUidBinding, true);
    assert.equal(res.employee?.employeeId, "EMP001");
    assert.equal(res.employee?.departmentId, "DEP_ACTUARIAL");
    assert.equal(res.employee?.role, "Department Head");
  }

  // 2. Existing employee with different capitalization & leading/trailing spaces -> matches reliably
  {
    const messyInput = "  Abebe.Bikila@EthiopianRe.COM  ";
    assert.equal(normalizeEmail(messyInput), "abebe.bikila@ethiopianre.com");

    const variants = buildTitleCaseEmailCandidates("abebe.bikila@ethiopianre.com");
    assert.ok(variants.includes("Abebe.Bikila@ethiopianre.com"));
    assert.ok(variants.includes("Abebe.bikila@ethiopianre.com"));
    assert.ok(variants.includes("ABEBE.BIKILA@ETHIOPIANRE.COM"));

    const mixedCaseEmp = makeEmployee({
      employeeId: "EMP002",
      fullName: "Abebe Bikila",
      email: "  Abebe.Bikila@EthiopianRe.COM ",
      departmentId: "DEP02",
      status: "Active",
    });
    const res = resolveEmployeeLinkCandidates({
      uid: "uid_abebe_new",
      email: "abebe.bikila@ethiopianre.com",
      employees: [mixedCaseEmp],
      targetRole: "Employee",
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, "linked");
    assert.equal(res.employee?.employeeId, "EMP002");
    assert.equal(res.matchedBy, "emailLower");
    assert.equal(res.needsUidBinding, true);
  }

  // 3. Employee already linked to the same Firebase UID -> continues normally without re-binding
  {
    const linkedEmp = makeEmployee({
      employeeId: "EMP003",
      fullName: "Chaltu Gemechu",
      email: "chaltu@ethiopianre.com",
      emailLower: "chaltu@ethiopianre.com",
      uid: "uid_chaltu_123",
      status: "Active",
    });
    const res = resolveEmployeeLinkCandidates({
      uid: "uid_chaltu_123",
      email: "  CHALTU@EthiopianRe.com ",
      employees: [linkedEmp],
      targetRole: "Employee",
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, "linked");
    assert.equal(res.employee?.employeeId, "EMP003");
    assert.equal(res.matchedBy, "uid");
    assert.equal(res.needsUidBinding, false);
  }

  // 4. Employee already linked to a different Firebase UID -> blocked & reported for HR intervention
  {
    const boundElsewhere = makeEmployee({
      employeeId: "EMP004",
      email: "selam@ethiopianre.com",
      uid: "uid_original_owner",
      status: "Active",
    });
    const loginAttempt = resolveEmployeeLinkCandidates({
      uid: "uid_other_account",
      email: "selam@ethiopianre.com",
      employees: [boundElsewhere],
      targetRole: "Employee",
    });
    assert.equal(loginAttempt.ok, false);
    assert.equal(loginAttempt.status, "uid_mismatch");
    assert.ok(loginAttempt.errorMessage?.includes("already linked to a different Firebase user account"));
  }

  // 5. Email not found in Employee Management -> returns exact required message
  {
    const resMissing = resolveEmployeeLinkCandidates({
      uid: "uid_stranger",
      email: "stranger@ethiopianre.com",
      employees: [makeEmployee({ employeeId: "EMP001", email: "abebe@ethiopianre.com" })],
      targetRole: "Employee",
    });
    assert.equal(resMissing.ok, false);
    assert.equal(resMissing.status, "unlinked_missing");
    assert.equal(
      resMissing.errorMessage,
      "Your account is authenticated, but no matching employee record was found. Please contact HR to verify your registered email address."
    );
    assert.equal(resMissing.errorMessage, NO_MATCHING_EMPLOYEE_MSG);
  }

  // 6. Multiple employee records sharing the same email -> blocked & reported (never auto-picked)
  {
    const dup1 = makeEmployee({ employeeId: "EMP010", email: "  Dup.User@ethiopianre.com " });
    const dup2 = makeEmployee({ employeeId: "EMP011", email: "dup.user@ethiopianre.com" });
    const resDup = resolveEmployeeLinkCandidates({
      uid: "uid_dup",
      email: "dup.user@ethiopianre.com",
      employees: [dup1, dup2],
      targetRole: "Employee",
    });
    assert.equal(resDup.ok, false);
    assert.equal(resDup.status, "duplicate_employees");
    assert.equal(resDup.conflictingEmployees?.length, 2);
    assert.ok(resDup.errorMessage?.includes("Multiple employee records share your email address"));

    // Also verify 1-UID-to-many-employees is blocked
    const uidDup1 = makeEmployee({ employeeId: "EMP020", email: "one@ethiopianre.com", uid: "uid_shared" });
    const uidDup2 = makeEmployee({ employeeId: "EMP021", email: "two@ethiopianre.com", uid: "uid_shared" });
    const resUidConflict = resolveEmployeeLinkCandidates({
      uid: "uid_shared",
      email: "one@ethiopianre.com",
      employees: [uidDup1, uidDup2],
      targetRole: "Employee",
    });
    assert.equal(resUidConflict.ok, false);
    assert.equal(resUidConflict.status, "uid_conflict");
    assert.equal(resUidConflict.conflictingEmployees?.length, 2);
  }

  // 7. Inactive / Suspended employee -> blocked even with matching UID or email
  {
    const inactiveEmp = makeEmployee({
      employeeId: "EMP007",
      email: "inactive@ethiopianre.com",
      uid: "uid_inactive",
      status: "Inactive",
    });
    const resInactive = resolveEmployeeLinkCandidates({
      uid: "uid_inactive",
      email: "inactive@ethiopianre.com",
      employees: [inactiveEmp],
      targetRole: "Employee",
    });
    assert.equal(resInactive.ok, false);
    assert.equal(resInactive.status, "inactive_employee");

    const suspendedAccountEmp = makeEmployee({
      employeeId: "EMP007B",
      email: "suspended@ethiopianre.com",
      status: "Active",
      accountStatus: "Suspended",
    });
    const resSuspended = resolveEmployeeLinkCandidates({
      uid: "uid_susp",
      email: "suspended@ethiopianre.com",
      employees: [suspendedAccountEmp],
      targetRole: "Employee",
    });
    assert.equal(resSuspended.ok, false);
    assert.equal(resSuspended.status, "inactive_employee");
  }

  // 8. Complete removal of Account Linking menu + preservation of Employee Management & ESS scoping
  {
    const empModule = APP_MODULES.find((m) => m.id === "employees");
    assert.ok(empModule, "Employees module must still exist");
    assert.equal(
      empModule.submenus.some((s) => s.id === "account_linking"),
      false,
      "account_linking submenu must be completely removed from APP_MODULES"
    );
    assert.deepEqual(
      empModule.submenus.map((s) => s.id),
      ["directory", "enrollment", "bulk_import"]
    );

    const allPerms = DEFAULT_ROLES.map((r) => getDefaultRolePermissions(r.id));
    allPerms.forEach((rp) => {
      assert.equal(
        "account_linking" in (rp.modulePermissions.employees?.submenus || {}),
        false,
        `${rp.roleId} default submenus must not include account_linking`
      );
    });

    const adminPerms = resolveUserPermissions(adminActor, DEFAULT_ROLES, allPerms);
    const hrPerms = resolveUserPermissions(hrActor, DEFAULT_ROLES, allPerms);
    const empPerms = resolveUserPermissions(empActor, DEFAULT_ROLES, allPerms);
    const audPerms = resolveUserPermissions(auditorActor, DEFAULT_ROLES, allPerms);
    const accPerms = resolveUserPermissions(accountantActor, DEFAULT_ROLES, allPerms);

    // Removed route is inaccessible across every role
    assert.equal(canAccessTab("employees_account_linking", adminPerms, "Administrator", "Active"), false);
    assert.equal(canAccessTab("employees_account_linking", hrPerms, "HR Officer", "Active"), false);
    assert.equal(canAccessTab("employees_account_linking", empPerms, "Employee", "Active"), false);
    assert.equal(canAccessTab("employees_account_linking", audPerms, "Auditor", "Active"), false);
    assert.equal(canAccessTab("employees_account_linking", accPerms, "Accountant", "Active"), false);

    // Core Employee Directory remains accessible to Admin & HR Officer
    assert.equal(canAccessTab("employees", adminPerms, "Administrator", "Active"), true);
    assert.equal(canAccessTab("employees_directory", hrPerms, "HR Officer", "Active"), true);

    // Legacy Firestore permission docs containing account_linking are stripped on normalize/safeguard
    const legacyAdminPerm = {
      ...getDefaultRolePermissions("Administrator"),
      modulePermissions: {
        ...getDefaultRolePermissions("Administrator").modulePermissions,
        employees: {
          ...getDefaultRolePermissions("Administrator").modulePermissions.employees,
          submenus: { directory: true, org: true, profiles: true, account_linking: true } as any,
        },
      },
    };
    const normalizedAdmin = normalizeRolePermissions(legacyAdminPerm);
    assert.equal("account_linking" in normalizedAdmin.modulePermissions.employees.submenus, false);
    const safeguarded = enforceAdminSafeguard(normalizedAdmin);
    assert.equal("account_linking" in safeguarded.modulePermissions.employees.submenus, false);

    // UID-based own employee lookup & scopeAppStateForEmployee
    const employeesList = [
      makeEmployee({ employeeId: "EMP001", email: "Abebe@EthiopianRe.com", uid: "uid_emp1" }),
      makeEmployee({ employeeId: "EMP002", email: "other@ethiopianre.com", uid: "uid_emp2" }),
    ];
    const resolvedOwn = resolveOwnEmployeeRecord(empActor, employeesList);
    assert.equal(resolvedOwn?.employeeId, "EMP001");

    const scoped = scopeAppStateForEmployee(
      {
        users: [empActor],
        departments: [],
        employees: employeesList,
        holidays: [],
        attendance: [],
        leaves: [],
        familyMembers: [],
        medicalExpenses: [],
        config: {} as any,
        logs: [],
        currentUser: empActor,
        emailLogs: [],
        salaryComponents: [],
        payrollPeriods: [],
        salaryStructures: [],
        salaryAdjustments: [],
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
      "",
      { ...empActor, employeeId: undefined }
    );
    assert.equal(scoped.employees.length, 1);
    assert.equal(scoped.employees[0].employeeId, "EMP001");
  }

  console.log("PASS (8/8 Automatic Employee Linking & Account Linking Menu Removal tests passed).");
}

run();
