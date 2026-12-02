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
  getModuleDataScope,
} from "../src/utils/rbacUtils";
import {
  normalizeEmail,
  resolveEmployeeLinkCandidates,
} from "../src/utils/employeeLinkingService";
import { scopeAppStateForEmployee, AppState } from "../src/dbStore";
import type { Department, Employee, User } from "../src/types";

function makeEmployee(overrides: Partial<Employee> & { employeeId: string; email: string }): Employee {
  return {
    firstName: "First",
    middleName: "Middle",
    lastName: "Last",
    fullName: "First Middle Last",
    gender: "Male",
    dob: "1990-01-01",
    phoneNumber: "+251911000000",
    address: "Addis Ababa",
    departmentId: "DEP_FIN",
    position: "Analyst",
    employmentType: "Permanent",
    hireDate: "2023-01-01",
    status: "Active",
    createdDate: "2023-01-01",
    createdBy: "admin@ethiopianre.com",
    updatedDate: "2026-01-01",
    updatedBy: "admin@ethiopianre.com",
    ...overrides,
  };
}

function runEmployeeOwnershipTests() {
  const allDefaultPerms = DEFAULT_ROLES.map((r) => getDefaultRolePermissions(r.id));

  const depts: Department[] = [
    {
      id: "DEP_FIN",
      name: "Finance & Accounts",
      code: "FIN",
      description: "Finance",
      headEmployeeId: "EMP010",
      status: "Active",
      createdDate: "2022-01-01",
      updatedDate: "2022-01-01",
    },
    {
      id: "DEP_OPS",
      name: "Reinsurance Operations",
      code: "OPS",
      description: "Operations",
      headEmployeeId: "EMP020",
      status: "Active",
      createdDate: "2022-01-01",
      updatedDate: "2022-01-01",
    },
  ];

  const emp1 = makeEmployee({
    employeeId: "EMP001",
    uid: "uid_emp1",
    email: "  Abebe.Bikila@EthiopianRe.com ",
    emailLower: "abebe.bikila@ethiopianre.com",
    fullName: "Abebe Bikila",
    departmentId: "DEP_FIN",
  });
  const emp2 = makeEmployee({
    employeeId: "EMP002",
    uid: "uid_emp2",
    email: "selam.tadesse@ethiopianre.com",
    emailLower: "selam.tadesse@ethiopianre.com",
    fullName: "Selam Tadesse",
    departmentId: "DEP_OPS",
  });
  const empFinPeer = makeEmployee({
    employeeId: "EMP003",
    uid: "uid_emp3",
    email: "peer.fin@ethiopianre.com",
    fullName: "Finance Peer",
    departmentId: "DEP_FIN",
  });
  const deptHeadEmp = makeEmployee({
    employeeId: "EMP010",
    uid: "uid_dh1",
    email: "dh.fin@ethiopianre.com",
    fullName: "Finance Dept Head",
    departmentId: "DEP_FIN",
  });
  const employees = [emp1, emp2, empFinPeer, deptHeadEmp];

  const emp1User: User = {
    id: "uid_emp1",
    fullName: "Abebe Bikila",
    email: "abebe.bikila@ethiopianre.com",
    password: "",
    role: "Employee",
    employeeId: "EMP001",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };
  const emp1Perms = resolveUserPermissions(emp1User, DEFAULT_ROLES, allDefaultPerms);
  assert.ok(emp1Perms);

  // 1. Two-employee isolation via assertEmployeeRecordAccess (note: never uid === employeeId)
  assert.notEqual(emp1User.id, emp1User.employeeId);
  for (const mod of ["employees", "attendance", "leaves", "payroll", "medical", "documents", "training", "requests"]) {
    assert.equal(
      assertEmployeeRecordAccess(emp1User, emp1Perms, mod, "EMP001", employees, depts).allowed,
      true,
      `EMP001 must access own ${mod} record`
    );
    assert.equal(
      assertEmployeeRecordAccess(emp1User, emp1Perms, mod, "EMP002", employees, depts).allowed,
      false,
      `EMP001 must NEVER access EMP002 ${mod} record`
    );
    assert.equal(
      assertEmployeeRecordAccess(emp1User, emp1Perms, mod, "uid_emp1", employees, depts).allowed,
      false,
      `Firebase UID must NOT be treated as employeeId on ${mod}`
    );
  }

  // 2. Complete state isolation across ALL collections in scopeAppStateForEmployee
  const fullState = {
    users: [emp1User, { ...emp1User, id: "uid_emp2", employeeId: "EMP002", email: "selam.tadesse@ethiopianre.com" }],
    departments: depts,
    employees,
    holidays: [],
    attendance: [
      { id: "ATT1", employeeId: "EMP001", date: "2026-02-01" } as any,
      { id: "ATT2", employeeId: "EMP002", date: "2026-02-01" } as any,
    ],
    leaves: [
      { id: "L1", employeeId: "EMP001" } as any,
      { id: "L2", employeeId: "EMP002" } as any,
    ],
    leaveEntitlements: [
      { id: "LE1", employeeId: "EMP001" } as any,
      { id: "LE2", employeeId: "EMP002" } as any,
    ],
    leaveBalances: [
      { id: "LB1", employeeId: "EMP001" } as any,
      { id: "LB2", employeeId: "EMP002" } as any,
    ],
    leaveCarryOvers: [
      { id: "CO1", employeeId: "EMP001" } as any,
      { id: "CO2", employeeId: "EMP002" } as any,
    ],
    leaveAdjustments: [
      { id: "LA1", employeeId: "EMP001" } as any,
      { id: "LA2", employeeId: "EMP002" } as any,
    ],
    leaveAuditLogs: [{ id: "LAL1" } as any],
    leaveImportLogs: [{ id: "LIL1" } as any],
    familyMembers: [
      { id: "FAM1", employeeId: "EMP001" } as any,
      { id: "FAM2", employeeId: "EMP002" } as any,
    ],
    medicalExpenses: [
      { id: "MED1", employeeId: "EMP001", recordedBy: "selam.tadesse@ethiopianre.com" } as any,
      { id: "MED2", employeeId: "EMP002", recordedBy: "abebe.bikila@ethiopianre.com" } as any,
    ],
    config: {} as any,
    logs: [{ id: "SYS1" } as any],
    currentUser: emp1User,
    emailLogs: [{ id: "EM1" } as any],
    salaryComponents: [],
    payrollPeriods: [],
    salaryStructures: [
      { id: "SS1", employeeId: "EMP001" } as any,
      { id: "SS2", employeeId: "EMP002" } as any,
    ],
    salaryAdjustments: [
      { id: "SA1", employeeId: "EMP001", status: "Approved" } as any,
      { id: "SA_PEND", employeeId: "EMP001", status: "Pending Approval" } as any,
      { id: "SA2", employeeId: "EMP002", status: "Approved" } as any,
    ],
    payrollRecords: [
      { id: "PR1", employeeId: "EMP001" } as any,
      { id: "PR2", employeeId: "EMP002" } as any,
    ],
    payslips: [
      { id: "PS1", employeeId: "EMP001" } as any,
      { id: "PS2", employeeId: "EMP002" } as any,
    ],
    payslipDistributionLogs: [{ id: "PDL1" } as any],
    payrollApprovals: [{ id: "PA1" } as any],
    payrollImportLogs: [{ id: "PIL1" } as any],
    payrollSettings: {} as any,
    roles: DEFAULT_ROLES,
    rolePermissions: allDefaultPerms,
    hrRequests: [
      { id: "HR1", employeeId: "EMP001" } as any,
      { id: "HR2", employeeId: "EMP002" } as any,
    ],
    notifications: [
      { id: "ANN1", category: "announcement" } as any,
      { id: "NOT1", category: "personal", recipientEmployeeId: "EMP001" } as any,
      { id: "NOT2", category: "personal", recipientEmployeeId: "EMP002" } as any,
    ],
    driveAssociations: [
      { id: "DOC1", targetType: "Employee", targetId: "EMP001" } as any,
      { id: "DOC2", targetType: "Employee", targetId: "EMP002" } as any,
      { id: "DOC3", targetType: "Department", targetId: "DEP_FIN" } as any,
    ],
    trainingRecords: [
      { id: "TR1", employeeId: "EMP001" } as any,
      { id: "TR2", employeeId: "EMP002" } as any,
    ],
    performanceEvaluations: [
      { id: "PE1", employeeId: "EMP001" } as any,
      { id: "PE2", employeeId: "EMP002" } as any,
    ],
    employeeBenefits: [
      { id: "EB1", employeeId: "EMP001" } as any,
      { id: "EB2", employeeId: "EMP002" } as any,
    ],
  } as AppState;

  const scoped = scopeAppStateForEmployee(fullState, "EMP001", emp1User);
  assert.deepEqual(scoped.employees.map((e) => e.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.attendance.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.leaves.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.leaveEntitlements.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.leaveBalances.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.leaveCarryOvers.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.leaveAdjustments.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.familyMembers.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.medicalExpenses.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.salaryStructures.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.salaryAdjustments.map((r) => r.id), ["SA1"]);
  assert.deepEqual(scoped.payrollRecords.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.payslips.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.hrRequests.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.notifications.map((r) => r.id), ["ANN1", "NOT1"]);
  assert.deepEqual(scoped.driveAssociations.map((r) => r.id), ["DOC1"]);
  assert.deepEqual(scoped.trainingRecords.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.performanceEvaluations.map((r) => r.employeeId), ["EMP001"]);
  assert.deepEqual(scoped.employeeBenefits.map((r) => r.employeeId), ["EMP001"]);
  assert.equal(scoped.logs.length, 0);
  assert.equal(scoped.emailLogs.length, 0);
  assert.equal(scoped.leaveAuditLogs.length, 0);
  assert.equal(scoped.leaveImportLogs?.length, 0);
  assert.equal(scoped.payslipDistributionLogs.length, 0);
  assert.equal(scoped.payrollApprovals.length, 0);
  assert.equal(scoped.payrollImportLogs.length, 0);

  // 3. Whitespace & case-insensitive email and UID matching
  assert.equal(normalizeEmail("  Abebe.Bikila@EthiopianRe.COM  "), "abebe.bikila@ethiopianre.com");

  const unlinkedEmp = makeEmployee({
    employeeId: "EMP050",
    uid: undefined,
    email: "  New.Staff@EthiopianRe.COM ",
    fullName: "New Staff",
  });
  const emailLinkRes = resolveEmployeeLinkCandidates({
    uid: "uid_new_staff",
    email: "new.staff@ethiopianre.com",
    employees: [unlinkedEmp, emp2],
    targetRole: "Employee",
  });
  assert.equal(emailLinkRes.ok, true);
  assert.equal(emailLinkRes.status, "linked");
  assert.equal(emailLinkRes.matchedBy, "emailLower");
  assert.equal(emailLinkRes.needsUidBinding, true);
  assert.equal(emailLinkRes.employee?.employeeId, "EMP050");

  const resolvedOwnByUid = resolveOwnEmployeeRecord(
    { ...emp1User, employeeId: undefined },
    [emp2, emp1]
  );
  assert.equal(resolvedOwnByUid?.employeeId, "EMP001");

  const resolvedOwnByEmail = resolveOwnEmployeeRecord(
    { ...emp1User, id: "uid_other_session", employeeId: undefined, email: "  abebe.bikila@ethiopianre.com " },
    [emp2, { ...emp1, uid: undefined }]
  );
  assert.equal(resolvedOwnByEmail?.employeeId, "EMP001");

  // 4. Blocking uid_conflict, uid_mismatch, duplicate_employees, inactive_employee, unlinked_missing
  const uidConflictRes = resolveEmployeeLinkCandidates({
    uid: "uid_shared",
    email: "a@ethiopianre.com",
    employees: [
      makeEmployee({ employeeId: "EMP_A", uid: "uid_shared", email: "a@ethiopianre.com" }),
      makeEmployee({ employeeId: "EMP_B", uid: "uid_shared", email: "b@ethiopianre.com" }),
    ],
    targetRole: "Employee",
  });
  assert.equal(uidConflictRes.ok, false);
  assert.equal(uidConflictRes.status, "uid_conflict");

  const dupEmailRes = resolveEmployeeLinkCandidates({
    uid: "uid_dup",
    email: "dup@ethiopianre.com",
    employees: [
      makeEmployee({ employeeId: "EMP_D1", email: "dup@ethiopianre.com" }),
      makeEmployee({ employeeId: "EMP_D2", email: "  DUP@EthiopianRe.com " }),
    ],
    targetRole: "Employee",
  });
  assert.equal(dupEmailRes.ok, false);
  assert.equal(dupEmailRes.status, "duplicate_employees");

  const uidMismatchRes = resolveEmployeeLinkCandidates({
    uid: "uid_intruder",
    email: "abebe.bikila@ethiopianre.com",
    employees: [emp1], // already bound to uid_emp1
    targetRole: "Employee",
  });
  assert.equal(uidMismatchRes.ok, false);
  assert.equal(uidMismatchRes.status, "uid_mismatch");

  const inactiveRes = resolveEmployeeLinkCandidates({
    uid: "uid_inact",
    email: "inactive@ethiopianre.com",
    employees: [
      makeEmployee({ employeeId: "EMP_INACT", uid: "uid_inact", email: "inactive@ethiopianre.com", status: "Inactive" }),
    ],
    targetRole: "Employee",
  });
  assert.equal(inactiveRes.ok, false);
  assert.equal(inactiveRes.status, "inactive_employee");

  const missingRes = resolveEmployeeLinkCandidates({
    uid: "uid_ghost",
    email: "ghost@ethiopianre.com",
    employees: [emp1, emp2],
    targetRole: "Employee",
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.status, "unlinked_missing");

  // 5. Bounded Employee permissions vs Department Head "team" scope
  assert.equal(hasPermission(emp1Perms, "employees", "create"), false);
  assert.equal(hasPermission(emp1Perms, "employees", "edit"), false);
  assert.equal(hasPermission(emp1Perms, "employees", "delete"), false);
  assert.equal(hasPermission(emp1Perms, "employees", "approve"), false);
  assert.equal(hasPermission(emp1Perms, "leaves", "create"), false);
  assert.equal(hasPermission(emp1Perms, "leaves", "edit"), false);
  assert.equal(hasPermission(emp1Perms, "leaves", "approve"), false);
  assert.equal(hasPermission(emp1Perms, "leaves", "delete"), false);
  assert.equal(hasPermission(emp1Perms, "medical", "create"), true);
  assert.equal(hasPermission(emp1Perms, "medical", "edit"), true);
  assert.equal(hasPermission(emp1Perms, "medical", "approve"), false);
  assert.equal(hasPermission(emp1Perms, "medical", "delete"), false);
  assert.equal(hasPermission(emp1Perms, "medical", "export"), false);
  assert.equal(hasPermission(emp1Perms, "medical", "print"), false);
  assert.equal(hasPermission(emp1Perms, "training", "create"), false);
  assert.equal(hasPermission(emp1Perms, "training", "edit"), false);
  assert.equal(hasPermission(emp1Perms, "training", "delete"), false);
  assert.equal(hasPermission(emp1Perms, "training", "approve"), false);
  assert.equal(hasPermission(emp1Perms, "requests", "view", "review_queue"), false);
  assert.equal(getModuleDataScope(emp1Perms, "training", "Employee"), "own");

  const deptHeadUser: User = {
    id: "uid_dh1",
    fullName: "Finance Dept Head",
    email: "dh.fin@ethiopianre.com",
    password: "",
    role: "Department Head",
    employeeId: "EMP010",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };
  const dhPerms = resolveUserPermissions(deptHeadUser, DEFAULT_ROLES, allDefaultPerms);
  assert.ok(dhPerms);
  assert.equal(getModuleDataScope(dhPerms, "employees", "Department Head"), "team");
  assert.equal(assertEmployeeRecordAccess(deptHeadUser, dhPerms, "employees", "EMP001", employees, depts).allowed, true);
  assert.equal(assertEmployeeRecordAccess(deptHeadUser, dhPerms, "employees", "EMP003", employees, depts).allowed, true);
  assert.equal(assertEmployeeRecordAccess(deptHeadUser, dhPerms, "employees", "EMP002", employees, depts).allowed, false);

  // 6. Static security & isolation checks across rules and source files
  const rulesText = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
  assert.ok(!rulesText.includes("recordedBy == request.auth.token.email"), "firestore.rules must not grant employee access by recordedBy email");
  assert.ok(rulesText.includes("existing().get('employeeId', null) in [null, '']"), "firestore.rules must permit initial linking when employeeId is null or empty string");
  assert.ok(rulesText.includes("existing().get('uid', null) in [null, '']"), "firestore.rules must permit initial UID binding when uid is null or empty string");
  assert.ok(rulesText.includes("hasOnly(['altPhoneNumber', 'emergencyContacts', 'updatedDate', 'updatedBy'])"), "firestore.rules must restrict employee self-edit strictly to altPhoneNumber and emergencyContacts");
  assert.ok(rulesText.includes("match /training_records/{recId}"), "firestore.rules must enforce rules for training_records");
  assert.ok(rulesText.includes("match /performance_evaluations/{evalId}"), "firestore.rules must enforce rules for performance_evaluations");
  assert.ok(rulesText.includes("match /employee_benefits/{benId}"), "firestore.rules must enforce rules for employee_benefits");

  const storageRulesText = fs.readFileSync(path.resolve("storage.rules"), "utf8");
  assert.ok(storageRulesText.includes("isOwnEmployeeFolder(employeeId)"), "storage.rules must scope employee folders by linked employeeId");
  assert.ok(storageRulesText.includes("allow read, write: if false;"), "storage.rules must deny unmatched paths");

  const syncText = fs.readFileSync(path.resolve("src/firebaseSync.ts"), "utf8");
  assert.ok(syncText.includes('if (collectionName === "users"'), "sanitizePayloadForFirestore must stamp ownerUid only on users collection");
  assert.ok(syncText.includes("hydrateWorkspaceWithDiagnostics"), "firebaseSync.ts must export hydrateWorkspaceWithDiagnostics");
  assert.ok(syncText.includes('"employee_salary_structures", scopedEmpId, normUserEmail, user.role, [], undefined, false'), "employee_salary_structures must disable email fallback");

  const appText = fs.readFileSync(path.resolve("src/App.tsx"), "utf8");
  assert.ok(appText.includes("hydrateWorkspaceWithDiagnostics"), "App.tsx must use hydrateWorkspaceWithDiagnostics");
  assert.ok(appText.includes("resetWorkspaceDataState"), "App.tsx must clear stale state on UID switch/logout/rejection");
  assert.ok(!appText.includes("localState.employees.find"), "App.tsx must not fall back to localState.employees when Firestore fails");

  const medText = fs.readFileSync(path.resolve("src/components/MedicalManagement.tsx"), "utf8");
  assert.ok(!medText.includes("c.recordedBy === currentUser.email"), "MedicalManagement must not bypass employeeId check via recordedBy email");
  assert.ok(medText.includes("UNAUTHORIZED_EMPLOYEE_RECORD_MSG"), "MedicalManagement must guard unauthorized employeeId targets");

  const vaultText = fs.readFileSync(path.resolve("src/components/DocumentVault.tsx"), "utf8");
  assert.ok(!vaultText.includes("localStorage.getItem(\"drive_associations\")"), "DocumentVault must not use unscoped localStorage drive_associations fallback");

  console.log("PASS: All strict employee data ownership, linking conflict, ESS isolation, and security rule assertions succeeded.");
  process.exit(0);
}

runEmployeeOwnershipTests();
