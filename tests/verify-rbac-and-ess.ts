import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import firebaseConfig from "../firebase-applet-config.json";
import {
  DEFAULT_ROLES,
  getDefaultRolePermissions,
  normalizeRolePermissions,
  resolveUserPermissions,
  hasPermission,
  assertEmployeeRecordAccess,
} from "../src/utils/rbacUtils";
import {
  canAccessTab,
  resolveCanonicalTab,
  getFirstPermittedTab,
} from "../src/utils/navigationUtils";
import { scopeAppStateForEmployee, AppState } from "../src/dbStore";
import {
  FIREBASE_PROJECT_ID,
  FIREBASE_STORAGE_BUCKET,
  FIREBASE_DATABASE_ID,
  verifyFirebaseConnection,
  getFirebaseErrorMessage,
  setActiveFirebaseUserRole,
  handleFirestoreError,
  subscribeFirestoreErrorNotices,
  OperationType,
} from "../src/firebase";
import type { User, RolePermissions } from "../src/types";

async function runVerification() {
  // 1. Verify Firebase SDK project alignment (ethiopian-re-hrms)
  assert.equal(firebaseConfig.projectId, "ethiopian-re-hrms");
  assert.equal(FIREBASE_PROJECT_ID, "ethiopian-re-hrms");
  assert.equal(FIREBASE_STORAGE_BUCKET, "ethiopian-re-hrms.firebasestorage.app");
  assert.equal(
    FIREBASE_DATABASE_ID,
    "ai-studio-ethiorehrms-c2e9c48f-f584-4674-aafe-ec9458ba3e0c"
  );

  // Check zero leftover references to old project inside src/
  const walkSrc = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkSrc(full));
      else if (/\.(ts|tsx|json)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walkSrc(path.resolve("src"))) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!content.includes("hrms-main-2d0ac"), `Stale project reference found in ${file}`);
  }

  // 2. Verify all 6 built-in system roles exist in DEFAULT_ROLES and HR Manager in rules
  const expectedRoles = [
    "Administrator",
    "HR Officer",
    "Department Head",
    "Employee",
    "Auditor",
    "Accountant",
  ];
  for (const r of expectedRoles) {
    assert.ok(
      DEFAULT_ROLES.some((dr) => dr.id === r),
      `Missing default role: ${r}`
    );
  }
  const rulesText = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
  assert.ok(rulesText.includes("'HR Manager'"), "Missing HR Manager support in firestore.rules");

  const allDefaultPerms = DEFAULT_ROLES.map((r) => getDefaultRolePermissions(r.id));
  const empUser: User = {
    id: "uid_emp1",
    fullName: "Abebe Bikila",
    email: "abebe@ethiopianre.com",
    password: "",
    role: "Employee",
    employeeId: "EMP001",
    status: "Active",
    emailVerified: true,
    createdDate: "2026-01-01",
  };

  // 3. Employee effective permissions & Medical / Help / ESS module checks
  const empPerms = resolveUserPermissions(empUser, DEFAULT_ROLES, allDefaultPerms);
  assert.ok(empPerms, "Employee resolved permissions must not be null");

  const allowedEmpModules = [
    "dashboard",
    "employees",
    "attendance",
    "leaves",
    "payroll",
    "requests",
    "medical",
    "documents",
    "notifications",
    "account",
    "help",
  ];
  for (const mod of allowedEmpModules) {
    assert.equal(hasPermission(empPerms, mod, "view"), true, `Employee should view ${mod}`);
  }

  // Blocked modules for Employee
  for (const blocked of ["departments", "reports", "settings"]) {
    assert.equal(hasPermission(empPerms, blocked, "view"), false, `Employee must NOT view ${blocked}`);
    assert.equal(canAccessTab(blocked, empPerms, "Employee", "Active"), false);
  }

  // Leaves must be strictly read-only (balances & history only; zero self-service booking) for Employee
  assert.equal(hasPermission(empPerms, "leaves", "view", "balances"), true);
  assert.equal(hasPermission(empPerms, "leaves", "view", "history"), true);
  assert.equal(hasPermission(empPerms, "leaves", "view", "register"), false);
  assert.equal(hasPermission(empPerms, "leaves", "view", "import"), false);
  assert.equal(hasPermission(empPerms, "leaves", "view", "apply"), false);
  assert.equal(hasPermission(empPerms, "leaves", "create"), false);
  assert.equal(hasPermission(empPerms, "leaves", "edit"), false);
  assert.equal(hasPermission(empPerms, "leaves", "approve"), false);
  assert.equal(hasPermission(empPerms, "leaves", "delete"), false);
  assert.equal(canAccessTab("leaves_balances", empPerms, "Employee", "Active"), true);
  assert.equal(canAccessTab("leaves_history", empPerms, "Employee", "Active"), true);
  assert.equal(canAccessTab("leaves_register", empPerms, "Employee", "Active"), false);
  assert.equal(canAccessTab("leaves_import", empPerms, "Employee", "Active"), false);
  assert.equal(canAccessTab("leaves_apply", empPerms, "Employee", "Active"), false);
  assert.equal(resolveCanonicalTab("leaves_applications", empPerms, "Employee", "Active"), "leaves_history");

  // Administrator & HR Officer must have leaves_import; Department Head, Auditor, Accountant must be denied
  const adminUser: User = { ...empUser, id: "uid_adm1", role: "Administrator", employeeId: undefined };
  const hrUser: User = { ...empUser, id: "uid_hr1", role: "HR Officer", employeeId: undefined };
  const auditorUser: User = { ...empUser, id: "uid_aud1", role: "Auditor", employeeId: undefined };
  const accountantUser: User = { ...empUser, id: "uid_acc1", role: "Accountant", employeeId: undefined };
  assert.equal(canAccessTab("leaves_import", resolveUserPermissions(adminUser, DEFAULT_ROLES, allDefaultPerms), "Administrator", "Active"), true);
  assert.equal(canAccessTab("leaves_import", resolveUserPermissions(hrUser, DEFAULT_ROLES, allDefaultPerms), "HR Officer", "Active"), true);
  assert.equal(canAccessTab("leaves_import", resolveUserPermissions(auditorUser, DEFAULT_ROLES, allDefaultPerms), "Auditor", "Active"), false);
  assert.equal(canAccessTab("leaves_import", resolveUserPermissions(accountantUser, DEFAULT_ROLES, allDefaultPerms), "Accountant", "Active"), false);

  // Department Head leaves must be read-only team scope (cannot register, import, edit, or approve)
  const deptHeadUser: User = {
    ...empUser,
    id: "uid_dh1",
    role: "Department Head",
    employeeId: "EMP010",
  };
  const deptHeadPerms = resolveUserPermissions(deptHeadUser, DEFAULT_ROLES, allDefaultPerms);
  assert.equal(hasPermission(deptHeadPerms, "leaves", "view"), true);
  assert.equal(hasPermission(deptHeadPerms, "leaves", "create"), false);
  assert.equal(hasPermission(deptHeadPerms, "leaves", "edit"), false);
  assert.equal(hasPermission(deptHeadPerms, "leaves", "approve"), false);
  assert.equal(hasPermission(deptHeadPerms, "leaves", "delete"), false);
  assert.equal(canAccessTab("leaves_register", deptHeadPerms, "Department Head", "Active"), false);
  assert.equal(canAccessTab("leaves_import", deptHeadPerms, "Department Head", "Active"), false);

  // Medical allows ESS create/edit (own scope) and strictly excludes approve/delete/policy/reports for Employee
  assert.equal(hasPermission(empPerms, "medical", "view", "dashboard"), true);
  assert.equal(hasPermission(empPerms, "medical", "view", "claims"), true);
  assert.equal(hasPermission(empPerms, "medical", "view", "family"), true);
  assert.equal(hasPermission(empPerms, "medical", "view", "policy"), false);
  assert.equal(hasPermission(empPerms, "medical", "view", "reports"), false);
  assert.equal(hasPermission(empPerms, "medical", "create"), true);
  assert.equal(hasPermission(empPerms, "medical", "edit"), true);
  assert.equal(hasPermission(empPerms, "medical", "approve"), false);
  assert.equal(hasPermission(empPerms, "medical", "delete"), false);
  assert.equal(canAccessTab("medical_claims", empPerms, "Employee", "Active"), true);
  assert.equal(canAccessTab("medical_policy", empPerms, "Employee", "Active"), false);
  assert.equal(canAccessTab("help", empPerms, "Employee", "Active"), true);
  assert.equal(resolveCanonicalTab("medical", empPerms, "Employee", "Active"), "medical_dashboard");
  assert.equal(getFirstPermittedTab(empPerms, "Employee"), "dashboard");

  // 4. Legacy Employee role_permissions doc auto-upgrades leaves to v4 read-only and medical to v5 ESS, while v5 respects Admin revocation
  const legacyEmpPerm: RolePermissions = {
    ...getDefaultRolePermissions("Employee"),
    essCapabilitiesVersion: undefined,
    essMigrated: true,
    modulePermissions: {
      ...getDefaultRolePermissions("Employee").modulePermissions,
      leaves: {
        enabled: true,
        submenus: { dashboard: true, apply: true, applications: true, balances: true },
        actions: { view: true, create: true, edit: true, delete: false, approve: false, export: false, print: false, manage: false },
      },
      medical: {
        enabled: false,
        submenus: {},
        actions: { view: false, create: false, edit: false, delete: false, approve: false, export: false, print: false, manage: false },
      },
      help: {
        enabled: false,
        submenus: {},
        actions: { view: false, create: false, edit: false, delete: false, approve: false, export: false, print: false, manage: false },
      },
    },
  };
  const upgradedLegacy = normalizeRolePermissions(legacyEmpPerm);
  assert.equal(upgradedLegacy.essCapabilitiesVersion, 5);
  assert.equal(hasPermission(upgradedLegacy, "medical", "view"), true);
  assert.equal(hasPermission(upgradedLegacy, "medical", "create"), true);
  assert.equal(hasPermission(upgradedLegacy, "medical", "edit"), true);
  assert.equal(hasPermission(upgradedLegacy, "help", "view"), true);
  assert.equal(hasPermission(upgradedLegacy, "leaves", "create"), false);
  assert.equal(hasPermission(upgradedLegacy, "leaves", "edit"), false);
  assert.equal(hasPermission(upgradedLegacy, "leaves", "view", "balances"), true);
  assert.equal(hasPermission(upgradedLegacy, "leaves", "view", "history"), true);

  const adminRevokedV5: RolePermissions = {
    ...getDefaultRolePermissions("Employee"),
    essCapabilitiesVersion: 5,
    modulePermissions: {
      ...getDefaultRolePermissions("Employee").modulePermissions,
      medical: {
        enabled: false,
        submenus: {},
        actions: { view: false, create: false, edit: false, delete: false, approve: false, export: false, print: false, manage: false },
      },
    },
  };
  const respectedV5 = normalizeRolePermissions(adminRevokedV5);
  assert.equal(hasPermission(respectedV5, "medical", "view"), false);
  assert.equal(hasPermission(respectedV5, "leaves", "create"), false);

  // 5. Record-level cross-employee isolation
  const ownAccess = assertEmployeeRecordAccess(empUser, empPerms, "medical", "EMP001", [], []);
  assert.equal(ownAccess.allowed, true);
  const otherAccess = assertEmployeeRecordAccess(empUser, empPerms, "medical", "EMP002", [], []);
  assert.equal(otherAccess.allowed, false);

  const rawState = {
    users: [empUser, { ...empUser, id: "uid_emp2", employeeId: "EMP002", email: "other@ethiopianre.com" }],
    departments: [],
    employees: [
      { employeeId: "EMP001", email: "abebe@ethiopianre.com" } as any,
      { employeeId: "EMP002", email: "other@ethiopianre.com" } as any,
    ],
    holidays: [],
    attendance: [{ id: "A1", employeeId: "EMP001" } as any, { id: "A2", employeeId: "EMP002" } as any],
    leaves: [{ id: "L1", employeeId: "EMP001" } as any, { id: "L2", employeeId: "EMP002" } as any],
    leaveEntitlements: [{ id: "ENT1", employeeId: "EMP001" } as any, { id: "ENT2", employeeId: "EMP002" } as any],
    leaveBalances: [{ id: "BAL1", employeeId: "EMP001" } as any, { id: "BAL2", employeeId: "EMP002" } as any],
    leaveCarryOvers: [{ id: "CO1", employeeId: "EMP001" } as any, { id: "CO2", employeeId: "EMP002" } as any],
    leaveAdjustments: [{ id: "ADJ1", employeeId: "EMP001" } as any, { id: "ADJ2", employeeId: "EMP002" } as any],
    leaveAuditLogs: [{ id: "LA1" } as any],
    leaveImportLogs: [{ id: "LIMP_1" } as any],
    familyMembers: [{ id: "F1", employeeId: "EMP001" } as any, { id: "F2", employeeId: "EMP002" } as any],
    medicalExpenses: [{ id: "M1", employeeId: "EMP001" } as any, { id: "M2", employeeId: "EMP002" } as any],
    config: {} as any,
    logs: [{ id: "LOG1" } as any],
    currentUser: empUser,
    emailLogs: [],
    salaryComponents: [],
    payrollPeriods: [],
    salaryStructures: [{ id: "S1", employeeId: "EMP001" } as any, { id: "S2", employeeId: "EMP002" } as any],
    salaryAdjustments: [
      { id: "SA1", employeeId: "EMP001", status: "Approved" } as any,
      { id: "SA2", employeeId: "EMP001", status: "Pending Approval" } as any,
      { id: "SA3", employeeId: "EMP002", status: "Approved" } as any,
    ],
    payrollRecords: [{ id: "PR1", employeeId: "EMP001" } as any, { id: "PR2", employeeId: "EMP002" } as any],
    payslips: [{ id: "PS1", employeeId: "EMP001" } as any, { id: "PS2", employeeId: "EMP002" } as any],
    payslipDistributionLogs: [],
    payrollApprovals: [],
    payrollImportLogs: [],
    roles: DEFAULT_ROLES,
    rolePermissions: allDefaultPerms,
    hrRequests: [{ id: "HR1", employeeId: "EMP001" } as any, { id: "HR2", employeeId: "EMP002" } as any],
    notifications: [
      { id: "N1", category: "announcement" } as any,
      { id: "N2", category: "personal", recipientEmployeeId: "EMP001" } as any,
      { id: "N3", category: "personal", recipientEmployeeId: "EMP002" } as any,
    ],
    driveAssociations: [
      { id: "D1", targetType: "Employee", targetId: "EMP001" } as any,
      { id: "D2", targetType: "Employee", targetId: "EMP002" } as any,
      { id: "D3", targetType: "Department", targetId: "DEP1" } as any,
    ],
  } as AppState;

  const scoped = scopeAppStateForEmployee(rawState, "EMP001", empUser);
  assert.equal(scoped.employees.length, 1);
  assert.equal(scoped.employees[0].employeeId, "EMP001");
  assert.equal(scoped.leaves.length, 1);
  assert.equal(scoped.leaveEntitlements?.length, 1);
  assert.equal(scoped.leaveBalances?.length, 1);
  assert.equal(scoped.leaveCarryOvers?.length, 1);
  assert.equal(scoped.leaveAdjustments?.length, 1);
  assert.equal(scoped.leaveAuditLogs?.length, 0);
  assert.equal(scoped.leaveImportLogs?.length, 0);
  assert.equal(scoped.medicalExpenses.length, 1);
  assert.equal(scoped.medicalExpenses[0].employeeId, "EMP001");
  assert.equal(scoped.familyMembers.length, 1);
  assert.equal(scoped.salaryAdjustments?.length, 1);
  assert.equal(scoped.salaryAdjustments?.[0].id, "SA1");
  assert.equal(scoped.logs.length, 0);
  assert.equal(scoped.notifications?.length, 2);
  assert.equal(scoped.driveAssociations?.length, 1);

  // 6. Active role error attribution and diagnostics check
  let capturedCategory = "";
  let capturedMsg = "";
  const unsub = subscribeFirestoreErrorNotices((info) => {
    capturedCategory = info.reasonCategory || "";
    capturedMsg = info.error;
  });
  setActiveFirebaseUserRole("Accountant");
  handleFirestoreError({ code: "permission-denied", message: "Missing perms" }, OperationType.LIST, "leaves");
  unsub();
  assert.equal(capturedCategory, "unauthenticated");
  assert.ok(capturedMsg.length > 0);
  const genericMsg = getFirebaseErrorMessage({ code: "unavailable" }, "Offline", "Employee");
  assert.equal(genericMsg, "Unable to synchronize your records. Please retry or contact the system administrator.");

  // 7. Live Firestore connectivity check against ethiopian-re-hrms
  const connected = await verifyFirebaseConnection();
  assert.equal(connected, true, "Firestore backend should be reachable on project ethiopian-re-hrms");

  console.log("PASS: All RBAC, ESS, cross-employee isolation, role diagnostics, and ethiopian-re-hrms connectivity checks succeeded.");
  process.exit(0);
}

runVerification().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
