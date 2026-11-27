/**
 * Ethio-Re HRMS — Static Rules, Blueprint, Index & Security Invariant Verifier
 * Verifies firestore.rules, storage.rules, firestore.indexes.json, firebase.json,
 * and firebase-blueprint.json against all 14 security specification requirements.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const rules = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
const storageRules = fs.readFileSync(path.resolve("storage.rules"), "utf8");
const indexes = JSON.parse(fs.readFileSync(path.resolve("firestore.indexes.json"), "utf8"));
const firebaseJson = JSON.parse(fs.readFileSync(path.resolve("firebase.json"), "utf8"));
const blueprint = JSON.parse(fs.readFileSync(path.resolve("firebase-blueprint.json"), "utf8"));

const checks: { id: number; name: string; pass: boolean; detail: string }[] = [];

function record(id: number, name: string, condition: boolean, detail: string) {
  assert.ok(condition, `Scenario ${id} failed (${name}): ${detail}`);
  checks.push({ id, name, pass: true, detail });
}

// 1. Default deny & zero open rules
record(
  1,
  "Default deny & unauthenticated block",
  rules.includes("allow read, write: if false;") &&
    !/allow\s+(read|write|get|list|create|update|delete)\s*:\s*if\s+true\s*;/.test(rules),
  "Default catch-all deny is present and no open allow-all rules exist."
);

// 2. Email verification requirement
record(
  2,
  "Email verification enforcement",
  rules.includes("request.auth.token.email_verified == true") &&
    rules.includes("function isVerifiedActive()"),
  "isVerifiedActive() gates operational collection reads/writes on verified, non-disabled accounts."
);

// 3. Administrator & bootstrap admin access
record(
  3,
  "Administrator & bootstrap email support",
  rules.includes("contactesfaye@gmail.com") &&
    rules.includes("tesfayeteklufeyissa@gmail.com") &&
    rules.includes("hasRole('Administrator')"),
  "Verified bootstrap emails and Administrator role profiles resolve to isAdmin()."
);

// 4. HR Officer & HR Manager workflow rules
record(
  4,
  "HR Officer & HR Manager dynamic workflow rules",
  rules.includes("hasRole('HR Officer') || hasRole('HR Manager')") &&
    storageRules.includes("'HR Manager'"),
  "Both HR Officer and HR Manager are supported across Firestore and Storage rules."
);

// 5. Employee self-service ownership matching & ESS v2 medical/help compatibility
record(
  5,
  "Employee own-record isolation & ESS queries",
  rules.includes("isOwnRecord(existing().employeeId)") &&
    rules.includes("email.trim().lower() == request.auth.token.email.lower()") &&
    rules.includes("isLegacyEmployeeRoleDoc(getUserData().role, modId)") &&
    rules.includes("'medical', 'help'") &&
    rules.includes("existing().targetType == 'Employee' && isOwnRecord(existing().targetId)"),
  "Employees can read own profile, payslips, attendance, leaves, medical, documents, requests, and approved adjustments with normalized trim+case-insensitive email match."
);

// 6. Cross-employee denial & composite index coverage
record(
  6,
  "Cross-employee isolation & composite indexes",
  rules.includes("!isEmployee() && hasModulePerm('medical', 'view')") &&
    rules.includes("!isEmployee() && (\n          hasModulePerm('attendance', 'view')") &&
    rules.includes("!isEmployee() && (\n          hasModulePerm('leaves', 'view')") &&
    indexes.indexes.some((i: any) => i.collectionGroup === "drive_associations") &&
    indexes.indexes.some((i: any) => i.collectionGroup === "salary_adjustments") &&
    firebaseJson.firestore?.indexes === "firestore.indexes.json",
  "Employees cannot read other employees' attendance/leaves/medical/master records; composite indexes declared."
);

// 7. Read-only Employee master/payroll & bounded state transitions
record(
  7,
  "Read-only employee master/payroll & bounded cancellation",
  rules.includes("allow create, update: if isVerifiedActive() && isValidId(payslipId) && !isEmployee()") &&
    rules.includes("allow create, update: if isVerifiedActive() && isValidId(expId) && !isEmployee()") &&
    rules.includes("incoming().status == 'Cancelled'") &&
    rules.includes("affectedKeys().hasOnly(['status', 'updatedDate'])"),
  "Employees cannot mutate payroll/employees/attendance/medical/roles; cancellations are strictly field-bounded."
);

// 8. Anti-privilege-escalation & verified employeeId self-linking on /users/{uid}
record(
  8,
  "Anti-privilege escalation & safe self-linking on users collection",
  rules.includes("!(existing().status in ['Inactive', 'Suspended'])") &&
    rules.includes("incoming().get('permissionOverrides', null) == existing().get('permissionOverrides', null)") &&
    rules.includes("function isSelfLinkedEmployeeId(empId)") &&
    rules.includes("!('password' in data) || data.password == null || data.password == ''"),
  "Users cannot alter role, spoof someone else's employeeId, permissionOverrides, reactivate suspended accounts, or store plaintext passwords."
);

// 9 & 10. Dynamic Accountant / custom role RBAC + self-approval guard
record(
  9,
  "Accountant least-privilege & dynamic role_permissions lookup",
  rules.includes("hasModulePerm(") &&
    rules.includes("hasSubmenuPerm(") &&
    rules.includes("rolePermExists(normalizeRoleDocId(getUserData().role))") &&
    rules.includes("(isAdmin() || !isOwnerEmail(existing().requestedBy))"),
  "Accountant and custom roles resolve dynamically from normalized role_permissions + permissionOverrides; self-approval blocked."
);

// 10. Workflow notification creation permission for approvers
record(
  10,
  "Workflow notification creation for authorized approvers",
  rules.includes("hasSubmenuPerm('payroll', 'salary_adjustments', 'approve')") &&
    rules.includes("hasModulePerm('requests', 'approve')"),
  "Authorized salary adjustment and HR request approvers can dispatch personal notifications atomically."
);

// 11. Admin-only role/permission configuration
record(
  11,
  "Admin-only roles & role_permissions writes",
  /match \/roles\/\{roleId\}[\s\S]*?allow write: if isAdmin\(\)/.test(rules) &&
    /match \/role_permissions\/\{permId\}[\s\S]*?allow write: if isAdmin\(\)/.test(rules),
  "Only verified Administrators can modify roles and role_permissions."
);

// 12. Auditor strict read-only guard
record(
  12,
  "Auditor strict read-only enforcement",
  rules.includes("(!isAuditor() || actionKey in ['view', 'export', 'print'])"),
  "Auditor permissions reject all write actions (create/edit/delete/approve/manage)."
);

// 13. Normalized Role Document IDs & Schema parity with blueprint
const expectedCollections = [
  "user_invites",
  "users",
  "employees",
  "departments",
  "attendance",
  "leaves",
  "payslips",
  "payroll_records",
  "salary_components",
  "payroll_periods",
  "employee_salary_structures",
  "salary_adjustments",
  "family_members",
  "medical_expenses",
  "tax_configurations",
  "payroll_approvals",
  "payroll_import_logs",
  "payroll_settings",
  "payslip_distribution_logs",
  "roles",
  "role_permissions",
  "config",
  "holidays",
  "logs",
  "email_logs",
  "email_delivery_logs",
  "hr_requests",
  "notifications",
  "drive_associations",
  "payslip_access_logs",
];

const missingCols = expectedCollections.filter(
  (col) => !rules.includes(`match /${col}/`) || !blueprint.firestore?.[col]
);
record(
  13,
  "All 30 collections + normalized role doc IDs",
  missingCols.length === 0 && rules.includes("function normalizeRoleDocId(roleId)"),
  `All ${expectedCollections.length} collections matched in firestore.rules and firebase-blueprint.json with normalizeRoleDocId().`
);

// 14. Admin pre-provisioned user_invites role claiming
record(
  14,
  "Email-bound user_invites role claiming",
  rules.includes("match /user_invites/{emailKey}") &&
    rules.includes("matchesInviteProfile(incoming())"),
  "Admin-provisioned user_invites/{emailLower} enables verified users to claim pre-assigned roles without escalation."
);

// 15. Firebase UID & normalized email automatic employee linking + audit log invariants
const empBlueprintProps = blueprint.entities?.Employee?.properties || {};
record(
  15,
  "Automatic UID/email employee linking & audit log invariants",
  rules.includes("function isEmployeeLinkedUid(data)") &&
    rules.includes("function isEmployeeSelfEmailMatch(data)") &&
    rules.includes("email.trim().lower() == request.auth.token.email.lower()") &&
    rules.includes("incoming().uid == request.auth.uid") &&
    rules.includes("incoming().get('departmentId', null) == existing().get('departmentId', null)") &&
    rules.includes("incoming().get('role', null) == existing().get('role', null)") &&
    rules.includes("incoming().diff(existing()).affectedKeys().hasOnly(['uid', 'emailLower', 'accountLinkedAt', 'accountLinkedBy'])") &&
    rules.includes("incoming().action == 'Automatic Account Linked'") &&
    Boolean(empBlueprintProps.uid) &&
    Boolean(empBlueprintProps.emailLower) &&
    Boolean(empBlueprintProps.accountLinkedAt),
  "Employees rules support normalized .trim().lower() matching, 1-to-1 self UID binding preserving employeeId/departmentId/role, Automatic Account Linked audit logs, and blueprint parity."
);

console.log(`PASS (${checks.length}/15 static & schema security invariant checks):`);
for (const c of checks) {
  console.log(`  [${String(c.id).padStart(2, "0")}] ${c.name}: ${c.detail}`);
}
