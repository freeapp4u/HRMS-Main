# ETRHRMS ESS & Dynamic RBAC Firestore Security Specification

## 1. Data & Access Invariants
1. **Default Deny**: All unmatched Firestore paths default to `allow read, write: if false;`. Never use `allow read, write: if true;`.
2. **Identity & Email Verification**: All operational workspace reads and writes require `request.auth != null` and `request.auth.token.email_verified == true` (except `test/connection` server-ping for signed-in users and initial unverified self-registration `users/{uid}` creation with `role == "Employee"` or pre-verified bootstrap/admin-invited role).
3. **Anti-Privilege Escalation**: Non-Administrator users can never modify `role`, `status` (except `Pending Verification` -> `Active` after email verification, never `Inactive`/`Suspended` -> `Active`), `employeeId`, or `permissionOverrides` on their own `/users/{uid}` document—unless syncing `role`/`employeeId` strictly to match an Admin-authored `/user_invites/{verifiedEmailLower}` document.
4. **Role Document ID Sanitization**: Role IDs with spaces (`HR Officer`, `Department Head`, `HR Manager`) normalize to `HR_Officer`, `Department_Head`, `HR_Manager` when stored in `/roles/{roleId}` and `/role_permissions/{permId}` so dynamic RBAC lookups work identically for system and custom roles.
5. **Multi-Role Authorization (`role_permissions` + `permissionOverrides`)**:
   - `Administrator` (plus verified bootstrap Admin emails) has full administrative access across all collections and is the only role able to manage `roles`, `role_permissions`, `config`, `user_invites`, and permanent deletes on core master/audit/user records.
   - `HR Officer`, `HR Manager` (if configured), `Department Head`, `Accountant`, and custom roles are dynamically authorized via `/roles/{roleDocId}`, `/role_permissions/{roleDocId}`, and optional `/users/{uid}.permissionOverrides` across modules, submenus, `submenuActions`, and all 8 actions (`view`, `create`, `edit`, `delete`, `approve`, `export`, `print`, `manage`), with safe baseline defaults for system roles when seed documents are not yet materialized.
   - `Auditor` has strictly read-only visibility across operational collections and audit logs, and cannot create, modify, or delete business records.
   - `Employee` is strictly isolated to Employee Self-Service (ESS) records matching their server-verified `employeeId` (`getUserData().employeeId`). Cross-employee queries return `PERMISSION_DENIED`.
6. **Read-Only Employee Payroll & Employment Master**: Employees cannot create, update, or delete `employees`, `attendance`, `payslips`, `payroll_records`, `employee_salary_structures`, `departments`, `roles`, `role_permissions`, `config`, `user_invites`, or `drive_associations`.
7. **Bounded ESS State Transitions**:
   - Employees may create `leaves` only for themselves with `status == "Active"`, and update only their own `Active` leave to `Cancelled` (`affectedKeys().hasOnly(['status', 'updatedDate'])`).
   - Employees may create `hr_requests` only for themselves with `status == "Pending"`, and update only their own `Pending` request to `Cancelled` (`affectedKeys().hasOnly(['status', 'updatedDate'])`).
   - Employees and staff may update `notifications` only on `['isRead', 'readByUserIds']` for announcements or notifications addressed to them (unless authorized with `notifications.edit`).
8. **Admin/Audit Separation**: Employees cannot read `logs`, `email_logs`, `email_delivery_logs`, `payroll_approvals`, `payroll_import_logs`, `payslip_distribution_logs`, or `payslip_access_logs`.
9. **Salary Adjustment Approval Gate & Privacy**:
   - Submitting/creating a `salary_adjustments` document (`Draft`, `Submitted`, `Pending Approval`) must keep `applicationStatus == "Not Applicable"` and never alters `employee_salary_structures`.
   - Employees can read only their own `salary_adjustments` where `status == "Approved"`; Employees can never create, approve, reject, or modify `salary_adjustments`.
   - Non-admin approvers (`HR Officer`, `HR Manager`, `Accountant` if granted `payroll.salary_adjustments.approve`) cannot self-approve a `salary_adjustments` request they created (`requestedBy == request.auth.token.email`).
   - Approved requests freeze `proposedBasicSalary` and `effectiveDate` and transition cleanly between `Scheduled` / `Failed` -> `Applied` with idempotent `NOTIF_SALADJ_{id}` creation.
   - `payslip_access_logs` is append-only (`allow update, delete: if false`) scoped to authenticated owners or authorized payroll/staff roles.

## 2. Security Verification Scenarios (Expected Outcomes)
1. **Unauthenticated read/write** on any protected collection -> `PERMISSION_DENIED`.
2. **Authenticated but unverified user (`email_verified: false`)** reading `/employees`, `/leaves`, `/payslips`, `/hr_requests`, `/roles` -> `PERMISSION_DENIED`.
3. **Administrator** reading/writing system config, `roles`, `role_permissions`, `users`, `user_invites`, `drive_associations`, `hr_requests`, and payroll -> `ALLOW`.
4. **HR Officer / HR Manager** managing employees, attendance, leaves, HR requests, salary adjustments (except self-created approval), and `drive_associations` -> `ALLOW`; modifying `roles`/`role_permissions`/`config` -> `PERMISSION_DENIED`.
5. **Employee (`EMP001`)** reading own profile, attendance, leaves, payslips, salary structure, approved salary adjustments, personal notifications, announcements, own HR requests, own documents (`drive_associations`) -> `ALLOW`.
6. **Employee (`EMP001`)** reading/modifying another employee's (`EMP002`) record (`employees`, `payslips`, `attendance`, `leaves`, `hr_requests`, `drive_associations`, `salary_adjustments`) -> `PERMISSION_DENIED`.
7. **Employee (`EMP001`)** creating/updating `salary_adjustments`, `employee_salary_structures`, `payslips`, `payroll_records`, `employees`, `attendance`, `roles`, or `notifications` announcements -> `PERMISSION_DENIED`.
8. **Employee (`EMP001`)** updating own `/users/{uid}` to escalate `role`, `employeeId`, `permissionOverrides`, or reactivate `Inactive`/`Suspended` status -> `PERMISSION_DENIED`.
9. **Accountant** under default least-privilege permissions reading permitted `employees`, `payroll`, `payslips`, `reports` -> `ALLOW`; reading `/medical_expenses`, `/leaves`, `/attendance`, `/drive_associations`, or writing `/salary_adjustments` -> `PERMISSION_DENIED`.
10. **Accountant** granted dynamic permission via `/role_permissions/Accountant` (e.g., `payroll.salary_adjustments.view/approve`) reading/approving non-self-requested adjustment -> `ALLOW`; after Admin revokes permission -> `PERMISSION_DENIED`.
11. **Accountant** writing `/role_permissions/Accountant` or `/roles/Accountant` or `/users/{other}` -> `PERMISSION_DENIED`.
12. **Auditor** reading operational collections & audit logs -> `ALLOW`; creating/updating/deleting any operational record -> `PERMISSION_DENIED`.
13. **Department Head** reading/approving team leaves & attendance (`HR_Officer` / `Department_Head` sanitized role ID lookup!) -> `ALLOW`; modifying `roles`, `role_permissions`, `config`, or `salary_adjustments` -> `PERMISSION_DENIED`.
14. **Pre-provisioned User Invite (`user_invites/{email}`)** claiming Admin-assigned role (`Accountant` / `HR Officer` / `HR Manager` / `Department Head`) on first verified login -> `ALLOW`; claiming a different non-Employee role not matching `user_invites/{email}` -> `PERMISSION_DENIED`.
